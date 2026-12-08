const sideNames = ['left', 'right'];
const isCount = n => Number.isSafeInteger(n) && n >= 0;
const observation = value => value === true ? 'observed' : value === false ? 'not-observed' : 'unreported';
const sideCounts = () => ({ hipFrames: 0, kneeFrames: 0, pairFrames: 0, adjacentLinks: 0, longestRun: 0 });

function summarizeRows(rows) {
  const sides = { left: sideCounts(), right: sideCounts() };
  const counts = { motionFrames: rows.length, usableMotionFrames: 0, targetAngleFrames: 0,
    anySameSidePairedFrames: 0, unexpectedFrameIndexes: 0 };
  const run = { left: 0, right: 0 };
  let previousIndex = null;

  for (const [position, row] of rows.entries()) {
    const index = isCount(row?.index) ? row.index : null;
    if (index !== position) counts.unexpectedFrameIndexes++;
    const adjacent = index !== null && previousIndex !== null && index === previousIndex + 1;
    previousIndex = index;
    // Match the probe's definition of a usable row and a recorded numerical angle.
    const usable = row?.quality === 'good' || row?.quality === 'partial';
    if (usable) counts.usableMotionFrames++;
    let anyAngle = false, anyPair = false;
    for (const side of sideNames) {
      const stats = sides[side];
      const hip = usable && Number.isFinite(row.angles?.[`${side}Hip`]);
      const knee = usable && Number.isFinite(row.angles?.[`${side}Knee`]);
      if (hip) stats.hipFrames++;
      if (knee) stats.kneeFrames++;
      anyAngle ||= hip || knee;
      if (hip && knee) {
        anyPair = true;
        stats.pairFrames++;
        if (adjacent && run[side] > 0) stats.adjacentLinks++;
        run[side] = adjacent ? run[side] + 1 : 1;
        stats.longestRun = Math.max(stats.longestRun, run[side]);
      } else run[side] = 0;
    }
    if (anyAngle) counts.targetAngleFrames++;
    if (anyPair) counts.anySameSidePairedFrames++;
  }
  return { sides, counts };
}

function summarizeTiming(stages) {
  const overlayClocks = new Set();
  let timingSamples = 0, overlaySamples = 0, overlayClockUnreported = false;
  for (const row of Array.isArray(stages) ? stages : []) {
    if (typeof row?.stage !== 'string' || !isCount(row.n) || !row.n) continue;
    timingSamples += row.n;
    if (row.stage !== 'overlay') continue;
    overlaySamples += row.n;
    if (typeof row.clock === 'string' && row.clock.length) overlayClocks.add(row.clock);
    else overlayClockUnreported = true;
  }
  return { timingSamples, overlaySamples, overlayClockGroups: overlayClocks.size, overlayClockUnreported };
}

function desktopChromeIndicated(environment) {
  const ua = environment?.ua;
  return environment?.android === false && environment.secureContext === true && typeof ua === 'string' &&
    /\bChrome\/\d/.test(ua) &&
    !/\b(?:Android|Mobile|iPhone|iPad|iPod|HeadlessChrome|Electron|Hermes)\b|(?:Edg(?:e|A|iOS)?|OPR|Opera|CriOS|SamsungBrowser)\/|;\s+wv\)/i.test(ua);
}

// An aggregate coverage description, not a T01 verdict. Never copies receipt text.
export function reviewCoverage(receipt) {
  const supported = receipt?.format === 'kinelab-t01-device-probe/1';
  const data = supported ? receipt : {};
  const exerciseValue = data.settings?.exercise?.activeExercise;
  const exercise = exerciseValue === 'squat' ? 'squat' : exerciseValue === 'free' ? 'free' : 'unknown';
  const sourceKind = data.source === 'replay-smoke' ? 'replay' : data.source === 'camera-request' ? 'camera-request' : 'unknown';
  const hasRows = Array.isArray(data.motionFrames);
  const { sides, counts: motion } = summarizeRows(hasRows ? data.motionFrames : []);
  const { overlayClockUnreported, ...timing } = summarizeTiming(data.stages);
  const inferenceAttempts = isCount(data.inference?.attempts) ? data.inference.attempts : 0;
  const poseDetections = isCount(data.inference?.detected33) ? data.inference.detected33 : 0;
  const hasQualifications = Array.isArray(data.qualifications);
  const qualifications = hasQualifications ? data.qualifications.length : 0;
  const cleanup = {
    allTracksEnded: observation(data.cleanup?.allTracksEnded),
    startAvailable: observation(data.cleanup?.startAvailable),
  };

  // A link is two adjacent usable rows paired on the same side, not a duration or adequacy criterion.
  const hasContinuity = sideNames.some(side => sides[side].adjacentLinks > 0);
  const coversEveryRow = sideNames.some(side => sides[side].longestRun === motion.motionFrames);
  const coverage = !motion.targetAngleFrames ? (timing.timingSamples ? 'timing-only' : 'no-angle-evidence')
    : !hasContinuity ? 'partial-angles'
    : coversEveryRow ? 'uninterrupted-pair' : 'partial-with-continuity';

  const blockers = [];
  if (!supported) blockers.push('unsupported-format');
  if (exercise !== 'squat') blockers.push('not-squat');
  if (exercise === 'squat' && data.settings?.tracking?.angleDimension !== 'auto') blockers.push('auto-not-indicated');
  if (exercise === 'squat' && Object.hasOwn(data, 'freeTracking')) blockers.push('mixed-exercise-indicators');
  if (sourceKind !== 'camera-request') blockers.push('not-camera-request');
  if (!desktopChromeIndicated(data.environment)) blockers.push('desktop-chrome-not-indicated');
  if (data.hardwareEligible !== true || !hasQualifications || qualifications) blockers.push('probe-qualified-or-unreported');
  if (!hasRows || motion.unexpectedFrameIndexes || data.motionCoverage?.total !== motion.motionFrames ||
      data.motionCoverage?.valid !== motion.usableMotionFrames) blockers.push('motion-records-inconsistent-or-missing');
  if (!poseDetections || poseDetections > inferenceAttempts || !timing.overlaySamples || overlayClockUnreported) {
    blockers.push('pose-or-overlay-evidence-missing');
  }
  if (timing.overlayClockGroups > 1) blockers.push('mixed-overlay-clocks');
  if (!hasContinuity) blockers.push('same-side-continuity-missing');
  if (cleanup.allTracksEnded !== 'observed' || cleanup.startAvailable !== 'observed') blockers.push('cleanup-not-observed');

  const diagnostic = exercise === 'free' || sourceKind === 'replay';
  return {
    exercise, sourceKind, coverage, physicalSource: 'unverified',
    disposition: diagnostic ? 'diagnostic-only' : blockers.length ? 'incomplete' : 'reviewable',
    counts: { ...motion, ...timing, inferenceAttempts, poseDetections, qualifications },
    sides, cleanup, blockers,
  };
}
