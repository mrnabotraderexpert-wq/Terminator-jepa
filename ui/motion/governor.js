import { downgrade, upgrade, ORDER } from './profile.js';

/** Surveille la fluidité : baisse d'un cran si trop lent, remonte prudemment si stable. */
export class FrameGovernor {
  constructor({ profile, cap = profile, frames = 60, lowFps = 40, highFps = 57, goodWindows = 3, onChange = () => {} }) {
    Object.assign(this, { profile, cap, frames, lowFps, highFps, goodWindows, onChange });
    this._dts = [];
    this._good = 0;
  }
  record(dtMs) {
    if (this.profile === 'off' || !(dtMs > 0)) return; // 'off' n'est jamais modifié automatiquement
    this._dts.push(dtMs);
    if (this._dts.length < this.frames) return;
    const avgFps = 1000 / (this._dts.reduce((a, b) => a + b, 0) / this._dts.length);
    this._dts = [];
    if (avgFps < this.lowFps) {
      this._good = 0;
      this._set(downgrade(this.profile));
    } else if (avgFps >= this.highFps && ++this._good >= this.goodWindows) {
      this._good = 0;
      this._set(upgrade(this.profile, this.cap));
    }
  }
  _set(next) {
    if (next !== this.profile && ORDER.includes(next)) {
      this.profile = next;
      this.onChange(next);
    }
  }
}
