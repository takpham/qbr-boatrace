"use strict";

function formatTime(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(total / 60)).padStart(2, "0");
  const s = String(total % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function safeColor(value, fallback) {
  return /^#[0-9a-fA-F]{6}$/.test(value || "") ? value : fallback;
}

function hatSvg() {
  return `
    <svg class="mini-hat" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="24" r="10" fill="#f6d7b0" stroke="#4A2E1B" stroke-width="2.4"></circle>
      <circle cx="16.5" cy="23" r="1.3" fill="#4A2E1B"></circle>
      <circle cx="23.5" cy="23" r="1.3" fill="#4A2E1B"></circle>
      <path d="M16.5 27.5c1.4 1.6 5.6 1.6 7 0" fill="none" stroke="#4A2E1B" stroke-width="1.6" stroke-linecap="round"></path>
      <path d="M6 20 L20 6 L34 20 Z" fill="#f0d27a" stroke="#4A2E1B" stroke-width="2.4" stroke-linejoin="round"></path>
      <path d="M8 20 H32" stroke="#4A2E1B" stroke-width="2.2"></path>
    </svg>
  `;
}

function face() {
  return hatSvg();
}

function shipById(state, id) {
  return state?.ships?.find((ship) => ship.id === id) || null;
}

function playerStillAboard(state, player) {
  if (!state || !player) return false;
  return state.ships.some((ship) => ship.crew.some((member) => member.id === player.id));
}

function boatSvg(ship) {
  const sail = safeColor(ship.sail || ship.color, "#e24b3b");
  const water = Math.max(0, Math.min(100, Number(ship.water) || 0));
  const crew = Math.max(1, Math.min(4, ship.crew?.length || 1));
  const faces = [];
  for (let i = 0; i < crew; i++) {
    const x = 46 + i * 16;
    faces.push(`
      <g transform="translate(${x} 52)">
        <circle cx="8" cy="12" r="7" fill="#f6d7b0" stroke="#4A2E1B" stroke-width="2"></circle>
        <circle cx="5.5" cy="11.5" r="1" fill="#4A2E1B"></circle>
        <circle cx="10.5" cy="11.5" r="1" fill="#4A2E1B"></circle>
        <path d="M5.5 14.5c1.2 1.3 4 1.3 5.2 0" fill="none" stroke="#4A2E1B" stroke-width="1.3" stroke-linecap="round"></path>
        <path d="M0 9 L8 0 L16 9 Z" fill="#f0d27a" stroke="#4A2E1B" stroke-width="2" stroke-linejoin="round"></path>
      </g>
    `);
  }
  const clipId = `hull-${String(ship.id || "ship").replace(/[^a-z0-9-]/gi, "")}`;
  // Solid wooden boat body: the open bowl between the two bow tips is filled with warm wood,
  // so no turquoise ocean shows inside the hull or under the sail.
  const body = "M18 62 L164 62 C136 96, 46 96, 18 62 Z";
  // Flood water rises inside the wooden body from the floor (~y=87) up to the gunwale (~y=63).
  const waterY = 88 - water * 0.25;
  const flood = water > 0
    ? `<rect x="10" y="${waterY.toFixed(1)}" width="160" height="40" fill="#3d8fe0" opacity="0.92"></rect>
        <path d="M10 ${(waterY + 1.2).toFixed(1)} H170" stroke="#8fc4f2" stroke-width="2"></path>`
    : "";
  return `
    <svg class="boat" viewBox="0 0 180 108" aria-hidden="true">
      <clipPath id="${clipId}"><path d="${body}"></path></clipPath>
      <path d="${body}" fill="#C87D3B"></path>
      <g clip-path="url(#${clipId})">
        <path d="M10 72 C60 84, 120 84, 170 72" fill="none" stroke="#A85F24" stroke-width="2" opacity="0.7"></path>
        <path d="M10 80 C60 90, 120 90, 170 80" fill="none" stroke="#A85F24" stroke-width="2" opacity="0.7"></path>
        ${flood}
      </g>
      <path d="M18 62 L164 62" stroke="#4A2E1B" stroke-width="3.2" stroke-linecap="round"></path>
      <path d="M84 12 V80" stroke="#4A2E1B" stroke-width="5" stroke-linecap="round"></path>
      <path d="M18 62 C46 96, 136 96, 164 62 L150 84 C124 102, 58 102, 32 84 Z" fill="#A85F24" stroke="#4A2E1B" stroke-width="4.5" stroke-linejoin="round"></path>
      <path d="M40 88 C64 95, 116 95, 142 88" fill="none" stroke="#C87D3B" stroke-width="2.2" stroke-linecap="round" opacity="0.8"></path>
      <g transform="translate(0 3)">
        <path d="M88 16 L154 60 L88 64 Z" fill="${sail}" stroke="#4A2E1B" stroke-width="4.5" stroke-linejoin="round"></path>
        <path d="M88 30 H136" stroke="#4A2E1B" stroke-width="2.6"></path>
        <path d="M88 43 H144" stroke="#4A2E1B" stroke-width="2.6"></path>
        <path d="M88 55 H150" stroke="#4A2E1B" stroke-width="2.6"></path>
        <path d="M84 14 L106 22 L84 30 Z" fill="#f6d34a" stroke="#4A2E1B" stroke-width="2.6" stroke-linejoin="round"></path>
      </g>
      ${faces.join("")}
    </svg>
  `;
}

function setText(el, value) {
  if (el) el.textContent = value;
}
