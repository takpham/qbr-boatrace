"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createGame } = require("../game");

const ROOT = path.join(__dirname, "..");
const SCAN_EXT = new Set([".js", ".html", ".css", ".md", ".json"]);
const SKIP_DIRS = new Set(["node_modules", ".git"]);
const VIETNAMESE = /[ăâêôơưđĂÂÊÔƠƯĐáàảãạắằẳẵặấầẩẫậéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵÁÀẢÃẠẮẰẲẴẶẤẦẨẪẬÉÈẺẼẸẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌỐỒỔỖỘỚỜỞỠỢÚÙỦŨỤỨỪỬỮỰÝỲỶỸỴ]/;
const INTERNAL = /\b(Alpha|Beta|Gamma|Epsilon|iProtek|MyTechcomLife|SharedPlatform|AILab|Techcombank|Techcom)\b/;

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (SCAN_EXT.has(path.extname(entry.name))) files.push(full);
  }
  return files;
}

describe("open-source English copy", () => {
  it("has no leftover Vietnamese strings or internal squad names", () => {
    const leftovers = [];
    for (const file of walk(ROOT)) {
      const rel = path.relative(ROOT, file);
      if (rel === "package-lock.json" || rel === path.join("test", "english-copy.test.js")) continue;
      const text = fs.readFileSync(file, "utf8");
      if (VIETNAMESE.test(text)) leftovers.push(`${rel}: Vietnamese text`);
      if (INTERNAL.test(text)) leftovers.push(`${rel}: internal squad or company name`);
    }
    assert.deepEqual(leftovers, []);
  });

  it("uses English host, phone, and control labels", () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
    const playHtml = fs.readFileSync(path.join(ROOT, "public/play.html"), "utf8");
    assert.match(indexHtml, /Waiting for the first scan/);
    assert.match(indexHtml, /Harbor open/);
    assert.match(indexHtml, /QBR · Quarterly Boat Race/);
    assert.match(playHtml, /Leave blank for a sea name/);
    assert.match(playHtml, /Patching!/);
    assert.match(playHtml, /Bailing/);
    assert.match(playHtml, /Golive!/);
    assert.match(playHtml, /Shipping/);
    assert.match(playHtml, /AI TURBO/);
    assert.doesNotMatch(playHtml, /nón lá|Tát nước|Đẩy thuyền/);
  });

  it("emits English race alerts and takeaways", () => {
    let t = 1_000_000;
    let n = 0;
    const game = createGame({
      now: () => t,
      random: () => 0.99,
      nameRandom: () => 0.1,
      idFactory: () => `id-${++n}`,
    });
    const joined = game.join({ name: "Ada" });
    game.start();
    const startAlert = game.snapshot().alerts.at(-1);
    assert.match(startAlert.text, /Cast off/);
    for (let i = 0; i < 200; i++) {
      game.act(joined.player.id, "ship");
      t += 530;
      if (game.snapshot().phase === "finished") break;
    }
    const done = game.snapshot();
    assert.equal(done.phase, "finished");
    assert.match(done.takeaway, /[A-Za-z]/);
    assert.doesNotMatch(done.takeaway, VIETNAMESE);
    for (const alert of done.alerts) {
      assert.doesNotMatch(alert.text, VIETNAMESE);
    }
  });
});
