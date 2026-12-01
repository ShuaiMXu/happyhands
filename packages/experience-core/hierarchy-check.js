// Zero-token geometric and structural heuristics for task hierarchy (#26).
//
// Functional tests can pass while a layout degrades into a flat definition list
// with wide label-to-value eye jumps or detached primary actions (the Domaroo
// failure mode). These heuristics never certify aesthetic quality on their own;
// they surface concrete, measurable layout risks during fast inner-loop checks
// and protocol reviews before locking an after-capture.

export const HIERARCHY_CHECK_VERSION = 'hierarchy-heuristics@1';

function numberOrNull(value) {
  const parsed = typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Inspect a captured state's DOM / layout telemetry for flat field-stacking,
 * excessive horizontal label-to-value reading distance, and detached primary actions.
 *
 * @param {object} input
 * @param {string} [input.stateKey]
 * @param {number} [input.viewportWidth]
 * @param {object} [input.dom]
 * @param {Array<{label?:string,value?:string,labelRect?:{x:number,y:number,width:number,height:number},valueRect?:{x:number,y:number,width:number,height:number},fontSize?:number|string,fontWeight?:number|string}>} [input.pairs]
 * @returns {{version: string, warnings: Array<{code: string, state: string, message: string, metrics: object}>}}
 */
export function evaluateTaskHierarchy({ stateKey = 'page', viewportWidth = 1280, dom = null, pairs = null } = {}) {
  const warnings = [];
  const rows = Array.isArray(pairs) ? pairs : (dom?.kvPairs || []);

  // 1. Excessive horizontal reading distance between a label and its paired value.
  for (const [index, pair] of rows.entries()) {
    const lRect = pair?.labelRect;
    const vRect = pair?.valueRect;
    if (!lRect || !vRect) continue;
    const sameRow = Math.abs((lRect.y ?? 0) - (vRect.y ?? 0)) <= Math.max(lRect.height || 24, vRect.height || 24);
    if (!sameRow) continue;
    const gap = Math.round((vRect.x ?? 0) - ((lRect.x ?? 0) + (lRect.width ?? 0)));
    const maxGap = Math.max(240, Math.round((viewportWidth || 1280) * 0.35));
    if (gap > maxGap) {
      warnings.push({
        code: 'excessive-reading-distance',
        state: stateKey,
        message: `${stateKey}: label "${pair.label || `#${index + 1}`}" is separated from its value by ${gap}px (exceeds ${maxGap}px eye-scan threshold). Group related decision facts closer together.`,
        metrics: { index, label: pair.label || null, gapPx: gap, thresholdPx: maxGap, viewportWidth }
      });
      break;
    }
  }

  // 2. Flat field-stacking: >= 5 consecutive key-value rows with identical typography
  //    (no visual primary/secondary hierarchy differentiation).
  if (rows.length >= 5) {
    const signatures = rows.map(pair => {
      const size = numberOrNull(pair?.valueFontSize ?? pair?.fontSize);
      const weight = numberOrNull(pair?.valueFontWeight ?? pair?.fontWeight);
      return size !== null && weight !== null ? `${Math.round(size)}:${Math.round(weight)}` : null;
    });
    if (signatures.every(Boolean) && new Set(signatures).size === 1) {
      warnings.push({
        code: 'flat-field-stack',
        state: stateKey,
        message: `${stateKey}: ${rows.length} consecutive key-value fields share identical typography (${signatures[0]}) without primary/secondary hierarchy. Prioritize the immediate decision and merge or defer secondary details.`,
        metrics: { fieldCount: rows.length, typography: signatures[0] }
      });
    }
  }

  // 3. Action-decision separation or button crowd on the visible viewport.
  const actions = dom?.actions || [];
  if (actions.length >= 8) {
    warnings.push({
      code: 'competing-visible-actions',
      state: stateKey,
      message: `${stateKey}: ${actions.length} visible actions compete in the same viewport; verify that one primary next action stands clear near the decision facts.`,
      metrics: { visibleActionCount: actions.length }
    });
  }

  return { version: HIERARCHY_CHECK_VERSION, warnings };
}
