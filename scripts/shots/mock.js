// Browser-side mock of the Tauri backend for the screenshot runner (scripts/shots/run.mjs).
// Injected with page.addInitScript(tauriMock, data) before the app loads, so it must be self-contained:
// no imports, no closures over module variables. Never part of ui/ or the app bundle.
//
// data = { library, workouts, profile, otherProfiles?, sync, garmin, services, freePower, mcp? }
// window.__shots: emit(event, payload) to fake Rust events, ride (virtual rider: target, free watts),
// calls[] / unknown[] for debugging. Saved devices auto-connect as in the app, no ?sim=1 needed.

/** Stands in for fit::power_metrics. scripts/shots/metrics-cases.json keeps the two in step. */
export function mockRideMetrics({ power, ftp }) {
  const p = power.filter((w) => w != null && w >= 0);
  const sum = p.reduce((a, b) => a + b, 0);
  let np = null;
  if (p.length >= 30) {
    let fourth = 0, window = 0;
    p.forEach((w, i) => { window += w - (p[i - 30] ?? 0); if (i >= 29) fourth += (window / 30) ** 4; });
    np = Math.round((fourth / (p.length - 29)) ** 0.25);
  }
  const load = np != null && ftp > 0;
  return {
    avgPower: p.length ? Math.round(sum / p.length) : null, np,
    intensity: load ? Math.round((np * 1000) / ftp) / 1000 : null,
    tss: load ? Math.round((power.length * np * np) / (36 * ftp * ftp)) : null,
    kj: p.length ? Math.round(sum / 1000) : null,
  };
}

export function tauriMock(data) {
  // deterministic "random" so unchanged screens give identical pixels: one generator for the app,
  // a separate one for the virtual rider, so the app's own random calls can't shift the rider's data
  const prng = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = prng(0x2f6b9a1d);
  const noise = prng(0x51ed270b);

  if (data.signedOut) data.garmin.connected = false;
  const profiles = [data.profile, ...(data.otherProfiles || [])];
  let profile = data.profile;
  const listeners = {};
  const shots = (window.__shots = { calls: [], unknown: [], emit: (ev, payload) => (listeners[ev] || []).forEach((fn) => fn({ event: ev, payload })) });
  const images = shots.images = new Map(data.images);
  shots.imageBatches = [];
  const reviews = new Map();
  const photos = shots.photos = new Map(data.photos);
  const recording = new Map();
  const appState = () => ({ profiles: profiles.map(({ id, name }) => ({ id, name })), profile: structuredClone(profile), sync: data.sync });
  const now = () => new Date().toISOString();
  // AI assistants (Settings → App): off like a fresh install unless data.mcp says otherwise
  data.mcp ||= { enabled: false, write: false, edit: false };
  const MCP_CMD = '/Applications/zwoTrainer.app/Contents/MacOS/zwotrainer';
  const mcpConfig = () => JSON.stringify({ mcpServers: { zwotrainer: { command: MCP_CMD, args: ['mcp'] } } }, null, 2);

  // ---- virtual devices: what Rust + a real trainer would do (connect, ERG targets, sensor and battery events)
  // The rider holds the ERG target (±2 %); in free ride / all-out efforts it rides `ride.free` watts (shots
  // can change window.__shots.ride). Sensor data comes once per ride second, also when fast-forwarded (?speed=N).
  const speed = Math.max(1, Number(new URLSearchParams(location.search).get('speed')) || 1);
  const ride = (shots.ride = { target: null, free: data.freePower ?? 200, cadence: 88, hr: 104, ftp: data.profile.settings.ftp || 250 });
  const NAMES = { trainer: 'Wahoo KICKR CORE', hr: 'HRM-Pro Plus' };
  const BATTERY = { hr: ['h1', 82], controller: ['c1', 24] };
  const status = (kind, extra = {}) => setTimeout(() => {
    shots.emit('device-status', { kind, connected: true, reconnecting: false, name: NAMES[kind] || 'Zwift Ride (left)', erg: kind === 'trainer', ...extra });
    if (BATTERY[kind]) shots.emit('battery', { kind, id: BATTERY[kind][0], level: BATTERY[kind][1] });
  }, 0);
  let feed = null;
  const startFeed = () => {
    if (feed) return;
    feed = setInterval(() => {
      const base = ride.target ?? ride.free;
      const power = Math.max(0, Math.round(base * (1 + (noise() - 0.5) * 0.04)));
      // cadence wanders around the rider's preferred 90 rpm (mean-reverting, so it never drifts into coach warnings)
      ride.cadence += (90 - ride.cadence) * 0.15 + (noise() - 0.5) * 2;
      // heart rate drifts towards a level set by the effort (slow, like a real rider)
      ride.hr += ((96 + (power / ride.ftp) * 62) - ride.hr) * 0.02;
      shots.emit('sensor', { power, cadence: Math.round(ride.cadence), speed: +(Math.cbrt(power) * 5.6).toFixed(1), hr: Math.round(ride.hr) });
    }, 1000 / speed);
  };

  const R = {
    ble_connect: ({ kind }) => { status(kind); if (kind === 'trainer') startFeed(); return { name: NAMES[kind], erg: kind === 'trainer', ergDenied: false }; },
    ble_disconnect: () => null,
    ctrl_connect: () => { status('controller', { count: 1, ids: ['c1'] }); return { name: 'Zwift Ride (left)' }; },
    ctrl_disconnect: () => null,
    trainer_set_power: ({ watts }) => { ride.target = watts; return null; },
    trainer_free_ride: () => { ride.target = null; return null; },
    trainer_resume: () => null,
    service_upload: async () => {
      await shots.holdService;
      return { id: 'i12345', url: 'https://intervals.icu/activities/i12345' };
    },
    app_state: appState,
    save_profile: ({ profile: p }) => {
      if (shots.failChoice && p.settings.garmin?.imageNoticeSeen) throw Error('Cannot save image preference');
      Object.assign(profile, structuredClone(p));
      return { ok: true };
    },
    garmin_import: ({ path }) => path,
    switch_profile: ({ id }) => { profile = profiles.find((p) => p.id === id); return appState(); },
    scan_library: () => {
      if (shots.scanError) throw shots.scanError;
      return shots.missing ? { ...data.library, exists: false, plans: [], singles: [] } : data.library;
    },
    pick_zwo_dir: () => {
      if (shots.folder === null) return null;
      shots.missing = false;
      data.library.exists = true;
      profile.settings.zwoDir = data.library.root = shots.folder ?? data.library.root;
      return data.library.root;
    },
    save_plan: async (args) => {
      shots.plan = structuredClone(args);
      const { name: id, root, weeks, overview } = args;
      if (shots.saveError) throw shots.saveError;
      if (root !== data.library.root) throw 'Workouts folder changed.';
      const taken = (name) => data.library.plans.some((p) => p.id === name);
      if (taken(id)) {
        let n = 2;
        while (taken(id + ' (' + n + ')')) n++;
        return { suggestion: id + ' (' + n + ')' };
      }
      const { expand } = await import('/js/builder/model.js');
      const { classify, estimateTss } = await import('/js/zwo.js');
      const workouts = weeks.flatMap((rows, i) => rows.map(({ day, blocks, name, protocol }) => {
        const { duration, segments } = expand(blocks);
        const file = id + '/Week' + String(i + 1).padStart(2, '0') + '_Day0' + day + '_' + name + '.zwo';
        const tags = protocol ? ['zwoTrainer:test:' + protocol] : [];
        data.workouts[file] = { file, workout: { name, duration, segments, tags } };
        return { file, name, title: name, week: i + 1, day, duration, tss: estimateTss(segments),
          zone: classify(segments), profile: segments.map((s) => [s.duration, s.p0, s.p1]) };
      }));
      data.library.plans.push({ id, name: id, description: overview, kind: 'plan', weeks: weeks.length,
        workouts, count: workouts.length, duration: workouts.reduce((n, w) => n + w.duration, 0) });
      if (shots.planDelay) await new Promise((resolve) => setTimeout(resolve, shots.planDelay));
      return { id };
    },
    save_workout: async ({ root, document, source }) => {
      if (root !== data.library.root) throw 'Workouts folder changed. Choose it again.';
      if (shots.saveError) throw shots.saveError;
      const { expand } = await import('/js/builder/model.js');
      const { classify, estimateTss } = await import('/js/zwo.js');
      const id = data.builderFolder ?? 'My Workouts';
      const file = source?.file || id + '/' + document.name + '.zwo';
      const { name, blocks } = document;
      const { duration, segments } = expand(blocks);
      const info = { file, built: true, name, title: name, duration, zone: classify(segments), tss: estimateTss(segments),
        profile: segments.map((s) => [s.duration, s.p0, s.p1]) };
      let folder = data.library.plans.find((p) => p.id === id);
      if (!folder) data.library.plans.push(folder = { id, name: 'My workouts', kind: 'collection', workouts: [] });
      folder.workouts = [info, ...folder.workouts.filter((w) => w.file !== file)];
      folder.count = folder.workouts.length;
      data.workouts[file] = { file, workout: { name, duration, segments }, editor: { document, source: { file, revision: now() } } };
      return { file, workout: data.workouts[file].workout };
    },
    load_workout: async ({ file }) => {
      if (shots.loadDelay) await new Promise((resolve) => setTimeout(resolve, shots.loadDelay));
      const w = data.workouts[file];
      if (!w) throw new Error(`fixture has no workout ${file}`);
      return w;
    },
    rebalance_preview: () => shots.rebalance ?? { moves: [], weeks: [] },
    rebalance_save: ({ id, moves }) => {
      shots.rebalanced = structuredClone({ id, moves });
      if (shots.saveError) throw shots.saveError;
      const plan = data.library.plans.find((p) => p.id === id);
      for (const { file, week, day } of moves) {
        const w = plan.workouts.find((x) => x.file === file);
        w.day = day;
        w.file = file.replace(/Week\d+_Day\d+/, 'Week' + String(week).padStart(2, '0') + '_Day0' + day);
        data.workouts[w.file] = { ...data.workouts[file], file: w.file };
      }
      plan.workouts.sort((a, b) => a.week - b.week || a.day - b.day);
    },
    trash_in_library: ({ rel }) => {
      for (const folder of data.library.plans) {
        folder.workouts = folder.workouts.filter((w) => w.file !== rel);
        folder.count = folder.workouts.length;
      }
      data.library.plans = data.library.plans.filter((p) => p.count && p.id !== rel);
      data.library.singles = data.library.singles.filter((w) => w.file !== rel);
      delete data.workouts[rel];
    },
    sync_targets: () => [
      { provider: 'icloud', label: 'iCloud Drive', path: '/Users/lena/Library/Mobile Documents/com~apple~CloudDocs', found: true },
      { provider: 'dropbox', label: 'Dropbox', path: null, found: false },
      { provider: 'nextcloud', label: 'Nextcloud', path: '/Users/lena/Nextcloud', found: true },
    ],
    sync_now: () => {
      data.sync.lastError = shots.cleanupFailed ? 'imageCleanupFailed' : null;
      return { at: now(), changed: false, pulled: 0, app: appState() };
    },
    garmin_connect: () => { data.garmin.connected = true; return data.garmin; },
    garmin_disconnect: () => { data.garmin.connected = false; },
    garmin_status: () => data.garmin,
    garmin_upload: async ({ rideId, path }) => {
      await shots.holdGarmin;
      if (!profile.history.some(h => rideId && h.rideId === rideId && h.fitPath === path)) throw Error('Unknown ride');
      return shots.garminPending ? {
        activityId: null, url: 'https://connect.garmin.com/modern/activities', importStatus: 'accepted', verification: { status: 'pending' },
      } : {
        activityId: 18273645, url: 'https://connect.garmin.com/modern/activity/18273645', importStatus: 'direct',
        verification: { status: 'verified', association: { rideId, accountId: 99, activityId: 18273645, basis: 'direct' } },
      };
    },
    garmin_check_activity: async ({ rideId }) => {
      await shots.holdCheck;
      if (shots.garminUnavailable) return { status: 'unresolved' };
      return { status: 'verified', association: { rideId, accountId: 99, activityId: 18273645, basis: 'exact' } };
    },
    activity_photo_status: ({ riderId, rideIds }) => {
      if (profile.id !== riderId || rideIds.length > 50) throw Error('Invalid request');
      const status = {};
      for (const id of rideIds) {
        const h = profile.history.find(row => row.rideId === id);
        const association = h?.garmin?.verification?.association;
        if (photos.has(id)) status[id] = photos.get(id);
        else if (data.garmin.connected && profile.settings.garmin?.mode !== 'off' && association?.accountId === 99
            && association.rideId === id && images.get(id)?.riderId === riderId) status[id] = { status: 'ready' };
      }
      return shots.holdPhotoStatus ? shots.holdPhotoStatus.then(() => status) : status;
    },
    attach_garmin_photo: async ({ riderId, rideId, automatic }) => {
      const settings = profile.settings.garmin;
      if (automatic && settings?.autoImage === false) throw Error('Automatic photos disabled');
      if (R.activity_photo_status({ riderId, rideIds: [rideId] })[rideId]?.status !== 'ready') throw Error('Not ready');
      const h = profile.history.find(row => row.rideId === rideId);
      if (!images.get(rideId)?.png.startsWith('iVBORw0KGgo')) return { status: 'unavailable' };
      const result = { ...h.garmin.verification.association, status: 'unknown' };
      photos.set(rideId, result);
      await shots.holdPhoto;
      if (!shots.lostPhoto) Object.assign(result, { status: 'confirmed', imageId: '11111111111141118111111111111111', at: now() });
      return result;
    },
    check_garmin_photo: ({ riderId, rideId }) => {
      const current = photos.get(rideId);
      if (profile.id !== riderId || current?.status !== 'unknown') throw Error('Unknown photo');
      const review = crypto.randomUUID();
      reviews.set(rideId, review);
      return { ...current, review };
    },
    retry_garmin_photo: ({ riderId, rideId, review }) => {
      const current = photos.get(rideId);
      if (profile.id !== riderId || !current) throw Error('Invalid request');
      if (current.status === 'unknown' ? !review || reviews.get(rideId) !== review : current.status !== 'failed') return current;
      reviews.delete(rideId);
      return Object.assign(current, { status: 'confirmed', imageId: '11111111111141118111111111111111', at: now() });
    },
    services_status: () => data.services,
    update_status: () => ({ auto: true, available: true }),
    mcp_status: () => ({ available: true, ...data.mcp, command: MCP_CMD, config: mcpConfig() }),
    mcp_prefs: ({ enabled, write, edit }) => { data.mcp = { enabled, write: enabled && write, edit: enabled && write && edit }; return { available: true, ...data.mcp, command: MCP_CMD, config: mcpConfig() }; },
    update_check: () => null,
    begin_activity_image: ({ riderId, rideId }) => {
      if (riderId !== profile.id || !profile.history.some(h => h.rideId === rideId)) throw Error('Unknown ride');
      const token = crypto.getRandomValues(new Uint32Array(4)).join('-');
      recording.set(rideId, { riderId, token });
      return token;
    },
    save_activity_image: async ({ riderId, rideId, token, png }) => {
      await shots.holdImage;
      const owner = recording.get(rideId);
      if (shots.failImage) throw Error('Cannot store image');
      if (!owner || riderId !== owner.riderId || token !== owner.token) throw Error('Unknown ride');
      images.set(rideId, { riderId, png });
      recording.delete(rideId);
    },
    activity_images: ({ riderId, rideIds }) => {
      if (profile.id !== riderId || rideIds.length > 50) throw Error('Invalid request');
      shots.imageBatches.push(rideIds.length);
      const status = {};
      for (const id of rideIds) {
        if (images.get(id)?.riderId === riderId) status[id] = 'ready';
        else if (recording.get(id)?.riderId === riderId) status[id] = 'failed';
      }
      return status;
    },
    export_activity_image: ({ riderId, rideId, cached }) => {
      if (shots.cancelExport) return 'cancelled';
      if (shots.exportExists) return 'exists';
      if (shots.failExport) throw Error('Cannot save image');
      if (profile.id !== riderId) throw Error('Rider changed');
      if (!cached && !images.get(rideId)?.png.startsWith('iVBORw0KGgo')) return 'unavailable';
      shots.exported = cached || R.read_activity_image({ riderId, rideId });
      return 'saved';
    },
    read_activity_image: ({ riderId, rideId }) => {
      const image = images.get(rideId);
      if (profile.id !== riderId || image?.riderId !== riderId || !image.png.startsWith('iVBORw0KGgo')) throw Error('Image unavailable');
      return image.png;
    },
    ride_metrics: (args) => window.__mockRideMetrics(args),
    save_activity: ({ ride }) => {
      // fit::Step takes unsigned watts: Rust rejects the whole ride otherwise
      if (ride.steps.some((s) => s.lo < 0 || s.hi < 0)) throw Error('invalid value: expected u32');
      if (shots.failFit) throw Error('Cannot save FIT');
      return { path: '/Users/lena/Library/Application Support/zwoTrainer/activities/ride.fit', summary: { distanceKm: 38.4 } };
    },
    ble_current: () => ({}),
    ctrl_list: () => [],
    keep_awake: () => null,
    // shots.windowDelay (ms): the native resize takes this long, so a test can resize the page meanwhile
    ride_window: async () => { if (shots.windowDelay) await new Promise((r) => setTimeout(r, shots.windowDelay)); return null; },
    ride_window_bar: (a) => { shots.bar = !!a.bar; return null; },
    ride_window_size: (a) => { shots.size = [a.width, a.height]; return null; },
  };
  window.__TAURI__ = {
    core: {
      invoke: async (cmd, args = {}) => {
        shots.calls.push(cmd);
        if (!(cmd in R)) { shots.unknown.push(cmd); return null; }
        return structuredClone(await R[cmd](args));
      },
    },
    event: {
      listen: async (ev, fn) => {
        (listeners[ev] ||= []).push(fn);
        return () => { listeners[ev] = listeners[ev].filter((f) => f !== fn); };
      },
    },
    app: { getVersion: async () => data.version || 'dev' },
  };
}
