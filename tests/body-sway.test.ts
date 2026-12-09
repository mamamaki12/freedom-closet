import { describe, expect, it } from "vitest";
import { FABRIC_SPECS } from "../src/body/fabric";
import { Sway } from "../src/body/sway";

/** 一定の速さで t 秒回してから止め、止めてから s 秒すすめる */
function spin(sway: Sway, omega: number, t: number, s: number) {
  const dt = 1 / 240;
  for (let k = 0; k < t / dt; k++) sway.step(dt, omega);
  for (let k = 0; k < s / dt; k++) sway.step(dt, 0);
}

describe("服の揺れ（sway）", () => {
  it("回すと、すそが遅れてひねれ、止めてしばらくすると元に戻る", () => {
    const sway = new Sway();
    sway.idle = 0;
    sway.add(FABRIC_SPECS.silky);
    spin(sway, 2, 0.6, 0);
    const moving = sway.state(0);
    // 左回り（正）に回すと、すそは遅れて逆向きにひねれる。速いほど外へ広がる
    expect(moving.twist).toBeLessThan(0);
    expect(moving.flare).toBeGreaterThan(0);
    spin(sway, 0, 0, 15);
    const still = sway.state(0);
    expect(Math.abs(still.twist)).toBeLessThan(1e-3);
    expect(Math.abs(still.flare)).toBeLessThan(1e-3);
    expect(sway.settled).toBe(true);
  });

  it("やわらかい布ほど大きく揺れる", () => {
    const sway = new Sway();
    sway.idle = 0;
    sway.add(FABRIC_SPECS.silky);
    sway.add(FABRIC_SPECS.denim);
    spin(sway, 3, 0.3, 0);
    expect(Math.abs(sway.state(0).twist)).toBeGreaterThan(Math.abs(sway.state(1).twist));
  });

  it("どんなに速く回しても、ひねれ・広がりは上限をこえない", () => {
    const sway = new Sway();
    sway.add(FABRIC_SPECS.silky);
    spin(sway, 40, 1, 0);
    const s = sway.state(0);
    expect(Math.abs(s.twist)).toBeLessThanOrEqual(0.3 + 1e-9);
    expect(s.flare).toBeLessThanOrEqual(0.016 + 1e-9);
    expect(Number.isFinite(s.ripple)).toBe(true);
  });
});
