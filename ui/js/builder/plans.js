// Drafts follow the rider. Only the creator in this particular library gets a recipe.
import { library, state, toast } from '../core.js';
import { t } from '../i18n/index.js';

const drafts = new Map();
const key = (id) => 'plan-draft-v1:' + id;
const prefix = (id) => 'plan-recipe-v1:' + id + ':';
const recipeKey = (folder, id = state.id, root = library.root) => prefix(id) + JSON.stringify([root, folder]);

export function planRecipe(folder) {
  try {
    const input = JSON.parse(localStorage.getItem(recipeKey(folder)));
    return input?.days?.length === 7 ? input : null;
  } catch { return null; }
}

export function readPlanDraft(id) {
  if (drafts.has(id)) return drafts.get(id);
  try {
    const value = localStorage.getItem(key(id));
    if (value === null) return null;
    const draft = JSON.parse(value);
    if (draft.input.days.length !== 7 || ![0, 1, 2, 3].includes(draft.step)) return;
    if (draft.plan) {
      // Older drafts kept a preview only while its answers matched.
      if (!('generated' in draft)) draft.generated = structuredClone(draft.input);
      if (draft.generated.days.length !== 7 || draft.plan.weeks.length !== draft.generated.weeks) return;
    } else if (draft.step === 3) return;
    return draft;
  } catch { /* Ask before replacing a draft we cannot read. */ }
}

export function writePlanDraft(id, draft) {
  drafts.set(id, draft);
  try {
    if (draft) localStorage.setItem(key(id), JSON.stringify(draft));
    else localStorage.removeItem(key(id));
  } catch { toast(t('bDraftError')); }
}

export function saveRecipe(folder, input, id, root) {
  const key = recipeKey(folder, id, root);
  try {
    if (input) localStorage.setItem(key, JSON.stringify(input));
    else localStorage.removeItem(key);
  } catch { toast(t('plStorage')); }
}

export function forgetPlanner(id) {
  writePlanDraft(id, null);
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(prefix(id))) localStorage.removeItem(k);
  } catch { toast(t('plStorage')); }
}
