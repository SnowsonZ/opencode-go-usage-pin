/* OpenCode Go quota UI kit — shared SVG generators for the preview page and static assets. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.QuotaUI = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const num = (v) => (Math.round(v * 100) / 100).toString().replace(/\.0+$/, "");

  // Floating-ball liquid colour follows the remaining quota: green >= 50, yellow >= 20, red < 20.
  const orbToneKey = (pct) => (pct >= 50 ? "green" : pct >= 20 ? "yellow" : "red");

  const THEMES = {
    light: {
      name: "light",
      pageBg: "#ffffff",
      stageBg: "#f7f8fa",
      surface1: "#ffffff",
      surface2: "#f1f3f6",
      surface3: "#e5e8ee",
      border: "rgba(15,23,42,0.10)",
      borderStrong: "rgba(15,23,42,0.14)",
      text: "#0b1220",
      textSoft: "#475569",
      textMuted: "#64748b",
      textFaint: "#94a3b8",
      accent: "#2563eb",
      success: "#16a34a",
      warning: "#d97706",
      danger: "#e11d48",
      orb: {
        shellFrom: "#ffffff",
        shellMid: "#f2f5fb",
        shellTo: "#dfe6f2",
        shellStroke: "#0f172a",
        shellStrokeOpacity: 0.1,
        tones: {
          green: { top: "#7ef0b0", mid: "#22c55e", bottom: "#15803d", wave: "#a7f3c4" },
          yellow: { top: "#fde68a", mid: "#f59e0b", bottom: "#d97706", wave: "#fde9a8" },
          red: { top: "#fda4af", mid: "#f43f5e", bottom: "#e11d48", wave: "#fecdd3" },
        },
        gloss: "#ffffff",
        glossOpacity: 0.78,
        sparkle: "#ffffff",
        sparkleOpacity: 0.55,
        rim: "#ffffff",
        rimOpacity: 0.55,
        shadow: "#0f172a",
        shadowOpacity: 0.16,
        badgeBg: "#ffffff",
        badgeBorder: "#0f172a",
        badgeBorderOpacity: 0.1,
        badgeShadow: 0.12,
        ink: "#0b1220",
        muted: "#64748b",
      },
      battery: {
        ink: "#0b0d12",
        empty: "#8c96a3",
      },
    },
    dark: {
      name: "dark",
      pageBg: "#0f1115",
      stageBg: "#14171c",
      surface1: "#191c22",
      surface2: "#22262e",
      surface3: "#2c313b",
      border: "rgba(255,255,255,0.09)",
      borderStrong: "rgba(255,255,255,0.14)",
      text: "#f5f7fb",
      textSoft: "#cbd5e1",
      textMuted: "#94a3b8",
      textFaint: "#64748b",
      accent: "#7aa7ff",
      success: "#4ade80",
      warning: "#fbbf24",
      danger: "#fb7185",
      orb: {
        shellFrom: "#2c3547",
        shellMid: "#1b2230",
        shellTo: "#101520",
        shellStroke: "#ffffff",
        shellStrokeOpacity: 0.14,
        tones: {
          green: { top: "#86efac", mid: "#34d399", bottom: "#059669", wave: "#6ee7a8" },
          yellow: { top: "#fde68a", mid: "#fbbf24", bottom: "#d97706", wave: "#fcd97a" },
          red: { top: "#fda4af", mid: "#fb7185", bottom: "#e11d48", wave: "#fda4af" },
        },
        gloss: "#ffffff",
        glossOpacity: 0.4,
        sparkle: "#ffffff",
        sparkleOpacity: 0.28,
        rim: "#ffffff",
        rimOpacity: 0.2,
        shadow: "#000000",
        shadowOpacity: 0.5,
        badgeBg: "#1e2430",
        badgeBorder: "#ffffff",
        badgeBorderOpacity: 0.13,
        badgeShadow: 0.35,
        ink: "#f8fafc",
        muted: "#94a3b8",
      },
      battery: {
        ink: "#f8fafc",
        empty: "#5c6675",
      },
    },
  };

  const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Arial, sans-serif";

  // Build a smooth periodic sine wave as a closed shape down to `bottom`.
  function wavePath(xMin, xMax, surfaceY, amp, period, phase, bottom) {
    const step = period / 8;
    const steps = Math.max(8, Math.ceil((xMax - xMin) / step));
    const dx = (xMax - xMin) / steps;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const x = xMin + i * dx;
      pts.push([x, surfaceY + amp * Math.sin((2 * Math.PI * x) / period + phase)]);
    }
    let d = `M ${num(pts[0][0])} ${num(pts[0][1])}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6;
      const c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6;
      const c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += ` C ${num(c1x)} ${num(c1y)} ${num(c2x)} ${num(c2y)} ${num(p2[0])} ${num(p2[1])}`;
    }
    d += ` L ${num(xMax)} ${bottom} L ${num(xMin)} ${bottom} Z`;
    return d;
  }

  /** Animated orb SVG: 55 x 58 = "5h xx%" badge 55x20 on top, 3px gap, 35px sphere below.
   *  Badge and sphere (center 27.5, 40.5) are horizontally CENTERED on the same axis in the
   *  55px box. Liquid is coloured by remaining quota: green >= 50, yellow >= 20, red < 20.
   *  The badge is wrapped in .orb-badge so interactive hosts can keep it hidden by default
   *  and reveal it on hover; static SVG files show it as-is. `opts.short` sets the small
   *  window prefix in the badge (default "5h"; e.g. "周"/"月" when another window is lower). */
  function orbSvg(level, themeName, opts) {
    const t = THEMES[themeName] || THEMES.light;
    const o = t.orb;
    const shortLabel = (opts && opts.short) || "5h";
    const pct = clamp(Math.round(Number(level) || 0), 0, 100);
    const id = `orb-${themeName}-${pct}`;
    const tone = o.tones[orbToneKey(pct)];
    const W = 55;
    const H = 58;
    const cx = 27.5;
    const cy = 40.5;
    const r = 17.5;
    const bottom = 58;
    const surfaceY = cy + r - (2 * r * pct) / 100;
    const liquidH = (2 * r * pct) / 100;
    const live = pct > 0;
    const hasBubbles = pct >= 22;

    // Liquid: two periodic wave layers; each translates exactly one period so the loop is seamless.
    const waveBack = live
      ? `<g clip-path="url(#sphere-${id})">` +
        `<path fill="${tone.wave}" opacity="0.55" d="${wavePath(-66.25, 121.25, surfaceY - 0.25, 1.25, 16.25, Math.PI * 0.6, bottom)}">` +
        `<animateTransform attributeName="transform" type="translate" from="0 0" to="-16.25 0" dur="3.6s" repeatCount="indefinite"/></path>` +
        `<path fill="url(#liquid-${id})" stroke="${o.gloss}" stroke-opacity="0.35" stroke-width="0.5" d="${wavePath(-77.5, 132.5, surfaceY, 1.5, 20, 0, bottom)}">` +
        `<animateTransform attributeName="transform" type="translate" from="0 0" to="-20 0" dur="3s" repeatCount="indefinite"/></path>` +
        bubbleMarkup(pct, surfaceY, liquidH, id, o) +
        `</g>`
      : "";

    const bubblesClip = hasBubbles
      ? `<clipPath id="bubble-${id}"><rect x="10.63" y="${num(surfaceY + 2.5)}" width="33.75" height="${num(bottom - surfaceY)}"/></clipPath>`
      : "";

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none" role="img" aria-label="OpenCode Go ${shortLabel} 剩余 ${pct}%">` +
      `<title>OpenCode Go ${shortLabel} 剩余 ${pct}%</title>` +
      `<defs>` +
      `<radialGradient id="shell-${id}" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(21.875 30.5) rotate(55) scale(28.75)">` +
      `<stop stop-color="${o.shellFrom}"/><stop offset="0.55" stop-color="${o.shellMid}"/><stop offset="1" stop-color="${o.shellTo}"/>` +
      `</radialGradient>` +
      `<linearGradient id="liquid-${id}" x1="27.5" y1="${num(surfaceY)}" x2="27.5" y2="58" gradientUnits="userSpaceOnUse">` +
      `<stop stop-color="${tone.top}"/><stop offset="0.55" stop-color="${tone.mid}"/><stop offset="1" stop-color="${tone.bottom}"/>` +
      `</linearGradient>` +
      `<linearGradient id="gloss-${id}" x1="15" y1="33" x2="27.5" y2="24.25" gradientUnits="userSpaceOnUse">` +
      `<stop stop-color="${o.gloss}" stop-opacity="0.9"/><stop offset="1" stop-color="${o.gloss}" stop-opacity="0"/>` +
      `</linearGradient>` +
      `<radialGradient id="innerShade-${id}" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(27.5 55.5) scale(18.75)">` +
      `<stop stop-color="${o.shadow}" stop-opacity="0"/><stop offset="1" stop-color="${o.shadow}" stop-opacity="0.16"/>` +
      `</radialGradient>` +
      `<clipPath id="sphere-${id}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath>` +
      bubblesClip +
      `<filter id="badgeShadow-${id}" x="-30%" y="-40%" width="160%" height="220%"><feDropShadow dx="0" dy="1" stdDeviation="1.5" flood-color="${o.shadow}" flood-opacity="${o.badgeShadow}"/></filter>` +
      `<filter id="soft-${id}" x="-80%" y="-260%" width="260%" height="620%"><feGaussianBlur stdDeviation="2.25"/></filter>` +
      `</defs>` +
      // Percentage badge above the sphere — centred on the same axis as the ball (x = 27.5)
      `<g class="orb-badge">` +
      `<g filter="url(#badgeShadow-${id})">` +
      `<rect x="0" y="0" width="55" height="20" rx="10" fill="${o.badgeBg}" stroke="${o.badgeBorder}" stroke-opacity="${o.badgeBorderOpacity}" stroke-width="0.9"/>` +
      `</g>` +
      `<text x="27.5" y="14.5" text-anchor="middle" font-family="${FONT}" style="font-variant-numeric:tabular-nums">` +
      `<tspan font-size="10" font-weight="500" fill="${o.muted}" letter-spacing="0.1">${shortLabel}</tspan>` +
      `<tspan dx="4.25" font-size="13" font-weight="600" fill="${o.ink}" letter-spacing="-0.12">${pct}%</tspan>` +
      `</text>` +
      `</g>` +
      // Ground contact shadow under the sphere
      `<ellipse cx="${cx}" cy="57.4" rx="11.5" ry="1.9" fill="${o.shadow}" opacity="${o.shadowOpacity}" filter="url(#soft-${id})"/>` +
      // Sphere shell
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#shell-${id})"/>` +
      waveBack +
      // Glass treatment above the liquid
      `<g clip-path="url(#sphere-${id})">` +
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#innerShade-${id})"/>` +
      `<path d="M 15.94 32.69 C 17.19 28 21.25 25.38 26.25 24.75" stroke="url(#gloss-${id})" stroke-width="3" stroke-linecap="round" opacity="${o.glossOpacity}"/>` +
      `<circle cx="35.88" cy="29.13" r="0.85" fill="${o.sparkle}" opacity="${o.sparkleOpacity}"/>` +
      `<circle cx="${cx}" cy="${cy}" r="17.03" stroke="${o.rim}" stroke-opacity="${o.rimOpacity}" stroke-width="0.7"/>` +
      `</g>` +
      `<circle cx="${cx}" cy="${cy}" r="${r}" stroke="${o.shellStroke}" stroke-opacity="${o.shellStrokeOpacity}" stroke-width="0.75"/>` +
      `</svg>`
    );
  }

  function bubbleMarkup(pct, surfaceY, liquidH, id, o) {
    if (pct < 22 || liquidH <= 7.5) return "";
    const defs = [
      { cx: 20.88, r: 1.19, dur: 3.8, begin: 0, phase: 0.82, rise: 0.56, op: 0.55 },
      { cx: 31.75, r: 0.81, dur: 4.9, begin: -1.5, phase: 0.9, rise: 0.5, op: 0.5 },
      { cx: 25.75, r: 0.66, dur: 3.2, begin: -0.7, phase: 0.72, rise: 0.48, op: 0.42 },
    ];
    let out = `<g clip-path="url(#bubble-${id})">`;
    for (const b of defs) {
      const y0 = surfaceY + liquidH * b.phase;
      const y1 = surfaceY + liquidH * (b.phase - b.rise);
      out +=
        `<circle cx="${b.cx}" r="${b.r}" fill="${o.gloss}">` +
        `<animate attributeName="cy" values="${num(y0)};${num(y1)}" dur="${b.dur}s" begin="${b.begin}s" repeatCount="indefinite"/>` +
        `<animate attributeName="opacity" values="0;${b.op};${b.op * 0.9};0" keyTimes="0;0.16;0.74;1" dur="${b.dur}s" begin="${b.begin}s" repeatCount="indefinite"/>` +
        `</circle>`;
    }
    return out + `</g>`;
  }

  function pctTextWidth(text, fontSize) {
    // Close approximation for SF / system semibold tabular digits at 12px.
    const scale = fontSize / 12;
    let w = 0;
    for (const ch of text) {
      if (ch === "%") w += 9.9;
      else if (ch === ".") w += 3.6;
      else if (ch >= "0" && ch <= "9") w += 7.15;
      else w += 6.5;
    }
    return (w - Math.max(0, text.length - 1) * 0.1) * scale;
  }

  /** Standalone two-tone vertical battery icon: solid body split ink/empty, separated nub.
   *  Upright 8.2 x 16 canvas so it matches 16px header icons top-to-bottom. Crisp corners
   *  (body r 1.0, nub rx 0.4); body 8.2 x 13.5, nub 3.4 x 1.9, gap 0.6. Ink fills from the
   *  bottom, so the grey empty area grows from the top downward as quota is consumed. */
  function batteryIconSvg(level, themeName, opts) {
    const t = THEMES[themeName] || THEMES.light;
    const b = t.battery;
    const pct = clamp(Math.round(Number(level) || 0), 0, 100);
    const o = opts || {};
    const W = 8.2;
    const H = 16;
    const w = o.w || W;
    const h = o.h || H;
    const id = o.id || `batt-${themeName}-${pct}`;
    const cx = W / 2;
    const bodyW = 8.2;
    const bodyH = 13.5;
    const bodyR = 1;
    const nubW = 3.4;
    const nubH = 1.9;
    const gap = 0.6;
    const bodyX = cx - bodyW / 2;
    const nubX = cx - nubW / 2;
    const nubY = 0;
    const bodyY = nubY + nubH + gap;
    const fillH = (bodyH * pct) / 100;
    const fill =
      pct > 0
        ? `<g clip-path="url(#body-${id})"><rect x="${num(bodyX)}" y="${num(bodyY + bodyH - fillH)}" width="${bodyW}" height="${num(fillH)}" fill="${b.ink}"/></g>`
        : "";
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${W} ${H}" fill="none" role="img" aria-label="5 小时剩余 ${pct}%">` +
      `<defs><clipPath id="body-${id}"><rect x="${num(bodyX)}" y="${num(bodyY)}" width="${bodyW}" height="${bodyH}" rx="${bodyR}"/></clipPath></defs>` +
      `<rect x="${num(nubX)}" y="${num(nubY)}" width="${nubW}" height="${nubH}" rx="0.4" fill="${b.empty}"/>` +
      `<rect x="${num(bodyX)}" y="${num(bodyY)}" width="${bodyW}" height="${bodyH}" rx="${bodyR}" fill="${b.empty}"/>` +
      fill +
      `</svg>`
    );
  }

  /** Bare inline widget: slim vertical battery + compact percent, no background or border.
   *  Height 24 matches the capsule row; the 8.2 x 16 icon is vertically centred in it and
   *  the 12px percent baseline lines up with the digits. */
  function batterySvg(level, themeName) {
    const t = THEMES[themeName] || THEMES.light;
    const b = t.battery;
    const pct = clamp(Math.round(Number(level) || 0), 0, 100);
    const id = `cap-${themeName}-${pct}`;
    const label = `${pct}%`;
    const fontSize = 12;
    const textW = pctTextWidth(label, fontSize);
    const height = 24;
    const iconX = 0;
    const iconW = 8.2;
    const iconH = 16;
    const iconY = (height - iconH) / 2;
    const gap = 5.6;
    const textX = iconX + iconW + gap;
    const width = Math.ceil(textX + textW);
    const textBaseline = 16.1;
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" role="img" aria-label="OpenCode Go 5 小时剩余 ${pct}%">` +
      `<title>OpenCode Go 5 小时剩余 ${pct}%</title>` +
      `<g transform="translate(${iconX} ${num(iconY)})">${batteryIconSvg(pct, themeName, {
        w: iconW,
        h: iconH,
        id: `bicon-${id}`,
      })}</g>` +
      `<text x="${textX}" y="${textBaseline}" font-family="${FONT}" font-size="${fontSize}" font-weight="600" letter-spacing="-0.1" fill="${b.ink}" style="font-variant-numeric:tabular-nums">${label}</text>` +
      `</svg>`;
    return svg;
  }

  return { THEMES, orbSvg, orbToneKey, batterySvg, batteryIconSvg, pctTextWidth };
});
