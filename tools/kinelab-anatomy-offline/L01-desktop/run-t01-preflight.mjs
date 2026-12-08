import { reviewCoverage } from './coverage-review.mjs';
import { syntheticScenarios } from './synthetic-receipts.mjs';

const increment = (counts, label) => { counts[label] = (counts[label] ?? 0) + 1; };
const bucketName = ({ exercise, sourceKind }) => sourceKind === 'replay' ? 'replay' : exercise === 'free' ? 'free'
  : exercise === 'squat' && sourceKind === 'camera-request' ? 'squatCameraRequest' : 'other';
const sideCounts = () => ({ pairFrames: 0, adjacentLinks: 0, longestRun: 0 });

if (process.argv.length > 2) {
  console.error('Synthetic receipts only. Run without arguments.');
  process.exitCode = 2;
} else {
  const receipts = syntheticScenarios();
  const result = { syntheticReceipts: receipts.length };
  for (const receipt of receipts) {
    const row = reviewCoverage(receipt);
    const group = result[bucketName(row)] ??= {
      receipts: 0, dispositions: {}, coverage: {}, cleanupObserved: 0, cleanupNotObserved: 0, cleanupUnreported: 0,
      motionFrames: 0, usableMotionFrames: 0, anySameSidePairedFrames: 0,
      sides: { left: sideCounts(), right: sideCounts() },
    };
    group.receipts++;
    increment(group.dispositions, row.disposition);
    increment(group.coverage, row.coverage);
    const observations = Object.values(row.cleanup);
    if (observations.includes('not-observed')) group.cleanupNotObserved++;
    else if (observations.includes('unreported')) group.cleanupUnreported++;
    else group.cleanupObserved++;
    group.motionFrames += row.counts.motionFrames;
    group.usableMotionFrames += row.counts.usableMotionFrames;
    group.anySameSidePairedFrames += row.counts.anySameSidePairedFrames;
    for (const side of ['left', 'right']) {
      group.sides[side].pairFrames += row.sides[side].pairFrames;
      group.sides[side].adjacentLinks += row.sides[side].adjacentLinks;
      group.sides[side].longestRun = Math.max(group.sides[side].longestRun, row.sides[side].longestRun);
    }
  }
  console.log(JSON.stringify(result));
}
