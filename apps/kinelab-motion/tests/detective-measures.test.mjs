import test from 'node:test'; import assert from 'node:assert/strict';
import { kneePathDeg, kneeGapRatio, lineDropDeg, leanDeg } from '../src/detective/measures.mjs';
const near = (a, b, tol = 0.02) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);
const D = Math.PI / 180;
/** Right leg on the image left: thigh and shank each tilted by half of the wanted angle. */
const leg = (deg, side) => { const s = side === 'right' ? 1 : -1, t = deg / 2 * D, hip = { x: 500, y: 300 }; const knee = { x: hip.x + s * 200 * Math.sin(t), y: hip.y + 200 * Math.cos(t) }; const ankle = { x: knee.x - s * 200 * Math.sin(t), y: knee.y + 200 * Math.cos(t) }; return [hip, knee, ankle]; };
test('known angles come back on both sides, in and out', () => { for (const side of ['left','right']) for (const d of [-30,-16,-5,0,5,9,16,30]) near(kneePathDeg(...leg(d, side), side), d); });
test('missing or collapsed points give null, never zero', () => { const [h,k,a] = leg(16,'right'); assert.equal(kneePathDeg(h, null, a, 'right'), null); assert.equal(kneePathDeg(h, h, a, 'right'), null); assert.equal(kneePathDeg(h, k, a, 'both'), null); assert.equal(kneePathDeg({ x: NaN, y: 1 }, k, a, 'right'), null); });
test('mirroring the picture flips the sign, so mirrored frames must be refused or unflipped', () => { const m = leg(16,'right').map(p => ({ x: 1000 - p.x, y: p.y })); near(kneePathDeg(...m, 'right'), -16); });
test('gap ratio, line drop and lean', () => { near(kneeGapRatio({x:600,y:1},{x:400,y:1},{x:650,y:1},{x:350,y:1}), 2/3); near(lineDropDeg({x:0,y:0},{x:100,y:100*Math.tan(6*D)}), 6); near(leanDeg({x:100,y:300},{x:100+200*Math.sin(7*D),y:300-200*Math.cos(7*D)}), 7); });
