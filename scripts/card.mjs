// The targeting card: a slim bar centered above the hotbar (46 px tall) so it hides little of the map.
// DOM only, animated with opacity/transform (compositor-only), so it costs no canvas frames.
import { MODULE_ID, t } from "./util.mjs";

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
  if (template) return t("Card.Area");
  if (touch) return t("Card.Touch", { range: normal, units });
  if (!(normal > 0)) return t("Card.NoRange");
  return long > normal ? t("Card.RangeLong", { range: normal, long, units }) : t("Card.Range", { range: normal, units });
}

export class TargetCard {
  constructor({ title, subtitle, img, rangeText, max, onConfirm, onCancel, onRemove }) {
    this.max = max; this.handlers = { onConfirm, onCancel, onRemove };
    const el = this.el = document.createElement("aside");
    el.className = "lt-card"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", t("Card.Aria"));
    el.style.bottom = `${dockBottom()}px`;
    el.innerHTML = `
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
          <button type="button" data-act="confirm" title="Enter">${t("Card.Confirm")} <kbd>Enter</kbd></button>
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
    this.rect = null;
    requestAnimationFrame(() => { el.dataset.state = "in"; this.rect = el.querySelector(".lt-frame").getBoundingClientRect(); });
  }

  /** Re-draw the chosen-target chips and the counter. */
  update(tokens) {
    if (!this.el?.isConnected) return;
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

  /** Fade out of the way while the pointer is near (rect is cached, no layout per move). */
  setNear(x, y) {
    const r = this.rect; if (!r || !this.el) return;
    const m = 70, near = x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;
    if ((this.el.dataset.near === "true") !== near) this.el.dataset.near = String(near);
  }

  close() {
    const el = this.el; if (!el) return; this.el = null;
    el.dataset.state = "out"; setTimeout(() => el.remove(), 240);
  }
}

export { MODULE_ID };
