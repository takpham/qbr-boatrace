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
  const waterY = 78 - water * 0.16;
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
  return `
    <svg class="boat" viewBox="0 0 180 108" aria-hidden="true">
      <path d="M18 62 C46 96, 136 96, 164 62 L150 84 C124 102, 58 102, 32 84 Z" fill="#c9844a" stroke="#4A2E1B" stroke-width="4.5" stroke-linejoin="round"></path>
      <clipPath id="${clipId}">
        <path d="M28 68 C54 94, 128 94, 154 68 L146 82 C122 96, 60 96, 38 82 Z"></path>
      </clipPath>
      <rect clip-path="url(#${clipId})" x="22" y="${waterY.toFixed(1)}" width="140" height="40" fill="#3d8fe0"></rect>
      <path d="M84 14 V64" stroke="#4A2E1B" stroke-width="4.5" stroke-linecap="round"></path>
      <path d="M88 16 L154 60 L88 64 Z" fill="${sail}" stroke="#4A2E1B" stroke-width="4.5" stroke-linejoin="round"></path>
      <path d="M88 30 H136" stroke="#4A2E1B" stroke-width="2.6"></path>
      <path d="M88 43 H144" stroke="#4A2E1B" stroke-width="2.6"></path>
      <path d="M88 55 H150" stroke="#4A2E1B" stroke-width="2.6"></path>
      <path d="M84 14 L106 22 L84 30 Z" fill="#f6d34a" stroke="#4A2E1B" stroke-width="2.6" stroke-linejoin="round"></path>
      ${faces.join("")}
    </svg>
  `;
}

function setText(el, value) {
  if (el) el.textContent = value;
}
