import { toast } from '../core.js';
import { t } from '../i18n/index.js';

// Keep the latest snapshot even after successful writes. Reads can fail later.
const session = new Map();
const key = (id) => 'workout-draft-v1:' + id;

// Only null means there is no draft. An unreadable draft still needs confirmation to replace.
export function loadDraft(id) {
  const cached = session.get(id);
  if (cached) {
    if (cached.failed) toast(t('bDraftError'));
    return cached.draft;
  }
  try {
    const stored = localStorage.getItem(key(id));
    if (stored === null) return null;
    // Older drafts may be edits. Never restore a source or revision from local storage.
    const { document, editing } = JSON.parse(stored);
    if (typeof document?.name === 'string' && Array.isArray(document.blocks)) {
      const draft = { document, editing: editing !== false };
      session.set(id, { draft });
      return draft;
    }
  } catch { /* Missing access or invalid JSON. */ }
  toast(t('bDraftError'));
}

export function storeDraft(id, draft) {
  let failed = false;
  try {
    if (draft) localStorage.setItem(key(id), JSON.stringify({ document: draft.document, editing: draft.editing }));
    else localStorage.removeItem(key(id));
  } catch {
    if (!session.get(id)?.failed) toast(t('bDraftError'));
    failed = true;
  }
  session.set(id, { draft: structuredClone(draft), failed });
}

export function detachDraft(id) {
  const draft = session.get(id)?.draft;
  if (draft) draft.source = null;
}
