/**
 * The range shown beside every live knee angle. The owner's rule: no live knee angle without one.
 * The number comes from the scored lab comparison (docs/detective/GATE-2.md) and only covers what was
 * accepted there. Anything else is marked as unknown; a number is never borrowed.
 */
const SOURCE = new URL('../detective/knowledge/trust-data.json', import.meta.url);
const TESTED_MODEL = 'full';
// The accepted cameras stood about 20 to 32 degrees from side-on. The next pair, at about 47 or more, was not accepted.
const NEAR_SIDE_ON_DEG = 35;
const MODEL_NAMES = { heavy: 'Heavy', full: 'Full', lite: 'Lite' };

const unknown = why => Object.freeze({ deg: null, short: '±?', long: 'Range unknown', spoken: 'range unknown',
  note: `±? means there is no accepted range for this knee angle. ${why}` });

export const UNKNOWN_RANGE = unknown('The accuracy data has not loaded.');

/** Recordings do not store which settings and view were used, so no range can be given for them. */
export const REPLAY_RANGE = unknown('Saved recordings have no tested range.');

export const isKnee = key => /knee$/i.test(String(key ?? ''));

/** The lab comparison covered single knee angles only, not a range of motion or a difference between two of them. */
export const changeMark = joint => (isKnee(joint) ? ` ${UNKNOWN_RANGE.short}` : '');

/** The data file, or null. A failed load leaves the range marked as unknown. */
export async function loadTrustData(fetcher = globalThis.fetch) {
  try {
    const response = await fetcher(SOURCE);
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export function kneeRange(trust, { exerciseId, model, angleDimension, yawDeg } = {}) {
  const measure = trust?.format === 'kinelab-detective.trust-data/1' && trust.measures?.find(m =>
    m.tracker === 'live' && m.movement === 'squat' && m.viewDeg === 70 && m.show === 'with_range');
  const ranges = measure ? measure.rows.map(row => row.rangeDeg) : [];
  if (!ranges.length || !ranges.every(value => Number.isFinite(value) && value > 0)) return UNKNOWN_RANGE;
  if (exerciseId !== 'squat') return unknown('The range is for squats only.');
  if (model !== TESTED_MODEL) {
    return unknown(`The range is for the Full model only${MODEL_NAMES[model] ? `; this session uses ${MODEL_NAMES[model]}` : ''}.`);
  }
  if (angleDimension !== 'auto') return unknown('The range is for the Auto angle setting only.');
  if (!Number.isFinite(yawDeg) || Math.abs(yawDeg) > NEAR_SIDE_ON_DEG) return unknown('The range is for a nearly side-on view only.');
  const deg = Math.round(Math.max(...ranges));
  return Object.freeze({ deg, short: `±${deg}°`, long: `±${deg}°`, spoken: `plus or minus ${deg}`,
    note: `This knee angle can be about ${deg}° off. That comes from ${trust.testedOn.people} people squatting in a lab, filmed from nearly side-on and compared at the deepest bend. Range of motion and differences between angles were not tested, so they show ±?.` });
}
