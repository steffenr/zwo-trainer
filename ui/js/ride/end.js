// The choices of the end-of-ride dialog (Ride.stop). Pure (only the translator), so node tests can pin them.
import { t } from '../i18n/index.js';

/**
 * Choices as [id, label, style] for choiceDialog. "Count as skipped" is offered for every plan entry,
 * a scheduled FTP test included: skipping it moves the plan on like any other workout, saves no test
 * result and changes no FTP, and the rider can unskip it later.
 */
export function endChoices({ test = false, planId = null } = {}) {
  return [
    ['resume', t('resume'), 'ghost'],
    ...(planId ? [['skip', t('countSkipped'), 'ghost']] : []),
    ['discard', t('discard'), 'ghost'],
    ['save', t(test ? 'finishEvaluate' : planId ? 'saveAsDone' : 'save'), 'primary'],
  ];
}
