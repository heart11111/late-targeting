// The targeting card: a slim bar centered above the hotbar (46 px tall) so it hides little of the map.
// Uses that can take several targets get a panel on top of it: a big count and everyone picked, with faces and names.
// DOM only, animated with opacity/transform (compositor-only), so it costs no canvas frames.
import { MODULE_ID, t } from "./util.mjs";

const SHOWN = 12;                                      // faces in the panel; the rest is a "+n"
const VIDEO = /\.(webm|mp4|m4v|ogv)$/i;

function dockBottom() {
  const hotbar = document.getElementById("hotbar")?.getBoundingClientRect();
  const vh = window.innerHeight;
  const clear = hotbar?.height && hotbar.top > vh / 2 && hotbar.top < vh ? vh - hotbar.top : 90;
  return Math.round(clear + 10);
}

function tokenImage(token) {
  const src = token?.document?.texture?.src ?? "";
  if (src && !VIDEO.test(src)) return src;
  return token?.actor?.img ?? "icons/svg/mystery-man.svg";
}

export function formatRange({ normal = 0, long = 0, units = "ft", template = false, touch = false } = {}) {
  if (template) return "";                               // the area on the map says it all
  if (touch) return t("Card.Touch", { range: normal, units });
  if (!(normal > 0)) return t("Card.NoRange");
  return long > normal ? t("Card.RangeLong", { range: normal, long, units }) : t("Card.Range", { range: normal, units });
}

export class TargetCard {
  constructor({ title, subtitle, img, rangeText, max, ready = false, describe, onConfirm, onCancel, onRemove }) {
    this.max = max; this.several = max !== 1; this.describe = describe ?? (() => ({})); this.handlers = { onConfirm, onCancel, onRemove };
    const el = this.el = document.createElement("aside");
    el.className = "lt-card"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", t("Card.Aria"));
    el.dataset.ready = String(ready);   // targets are already picked: confirming is all that is left
    el.style.bottom = `${dockBottom()}px`;
    el.dataset.several = String(this.several);
    el.innerHTML = `
      ${this.several ? `<div class="lt-roster" data-empty="true"><div class="lt-total" aria-live="polite"><b></b><span></span></div><div class="lt-faces"></div></div>` : ""}
      <div class="lt-glow" aria-hidden="true"></div>
      <div class="lt-frame">
        <div class="lt-art"><img alt=""></div>
        <div class="lt-body">
          <div class="lt-kicker"></div>
          <strong class="lt-title"></strong>
          <div class="lt-range"></div>
          <div class="lt-chips" aria-live="polite"></div>
        </div>
        <div class="lt-side">
          <span class="lt-count"></span>
          <button type="button" data-act="confirm" title="Enter">${t(ready ? "Card.UseNow" : "Card.Confirm")} <kbd>Enter</kbd></button>
          <button type="button" data-act="cancel" title="${t("Card.Cancel")} (Esc)" aria-label="${t("Card.Cancel")}">✕<kbd>Esc</kbd></button>
        </div>
        <i class="lt-sheen" aria-hidden="true"></i>
      </div>
      <p class="lt-hint"></p>`;
    el.querySelector(".lt-art img").src = img || "icons/svg/target.svg";
    el.querySelector(".lt-kicker").textContent = subtitle ?? t("Card.Kicker");
    el.querySelector(".lt-title").textContent = title ?? "";
    el.querySelector(".lt-range").textContent = rangeText ?? "";
    const hint = max === 1 ? t("Card.HintSingle") : t("Card.HintMulti");
    el.querySelector(".lt-hint").textContent = hint;
    el.querySelector(".lt-frame").title = hint;
    el.addEventListener("click", ev => {
      const act = ev.target.closest("button")?.dataset.act;
      if (act === "confirm") this.handlers.onConfirm?.();
      else if (act === "cancel") this.handlers.onCancel?.();
      const chip = ev.target.closest(".lt-chip");
      if (chip) this.handlers.onRemove?.(chip.dataset.tokenId);
    });
    document.body.append(el);
    requestAnimationFrame(() => { el.dataset.state = "in"; });
  }

  /** Re-draw the chosen-target chips and the counter. */
  update(tokens) {
    if (!this.el?.isConnected) return;
    if (this.several) return this.#roster(tokens);
    const chips = this.el.querySelector(".lt-chips");
    chips.replaceChildren(...tokens.map(tok => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "lt-chip"; b.dataset.tokenId = tok.id; b.title = t("Card.Remove");
      const img = document.createElement("img"); img.src = tokenImage(tok); img.alt = "";
      b.append(img);
      return b;
    }));
    const count = this.el.querySelector(".lt-count");
    const n = tokens.length;
    count.textContent = Number.isFinite(this.max) ? `${n} / ${this.max}` : t("Card.CountAny", { n });
    count.dataset.full = String(Number.isFinite(this.max) && n >= this.max);
    count.classList.remove("lt-bump"); void count.offsetWidth; count.classList.add("lt-bump");
  }

  /** Several targets: how many in large type, then who. Pressing a face takes that one out again. */
  #roster(tokens) {
    const box = this.el.querySelector(".lt-roster"), n = tokens.length, limited = Number.isFinite(this.max);
    const total = box.querySelector(".lt-total");
    total.querySelector("b").textContent = limited ? `${n} / ${this.max}` : String(n);
    total.querySelector("span").textContent = t(limited ? "Card.TotalOf" : "Card.Total");
    total.dataset.full = String(limited && n >= this.max);
    box.dataset.empty = String(!n);
    const faces = tokens.slice(0, n > SHOWN ? SHOWN - 1 : SHOWN).map(tok => {
      const { name = "", side = "" } = this.describe(tok) ?? {};
      const b = document.createElement("button");
      b.type = "button"; b.className = "lt-chip"; b.dataset.tokenId = tok.id; b.dataset.side = side; b.title = t("Card.Remove");
      const img = document.createElement("img"); img.src = tokenImage(tok); img.alt = "";
      const label = document.createElement("span"); label.textContent = name;
      b.append(img, label);
      return b;
    });
    if (n > SHOWN) { const more = document.createElement("div"); more.className = "lt-more"; more.textContent = `+${n - SHOWN + 1}`; faces.push(more); }
    box.querySelector(".lt-faces").replaceChildren(...faces);
  }

  close() {
    const el = this.el; if (!el) return; this.el = null;
    el.dataset.state = "out"; setTimeout(() => el.remove(), 240);
  }
}

export { MODULE_ID };
