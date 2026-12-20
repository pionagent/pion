import { describe, expect, it } from "vitest";
import { collectPhrases } from "../scripts/i18n-phrases";
import { langFromCookie, langRewritePath } from "./i18n/config";
import ES_API from "./i18n/es.api.json";
import ES from "./i18n/es.json";
import ZH_API from "./i18n/zh.api.json";
import ZH from "./i18n/zh.json";
import { tAgo, translate } from "./i18n/translate";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("languages", () => {
  it("every phrase the pages translate has a Chinese and a Spanish entry with the same placeholders", async () => {
    const phrases = await collectPhrases();
    expect(phrases.length).toBeGreaterThan(200);
    for (const [name, table] of [["zh", ZH], ["es", ES]] as const) {
      const t = table as Record<string, string>;
      const missing = phrases.filter((p) => !(p in t));
      expect(missing, `${name} missing`).toEqual([]);
      for (const p of phrases) expect(placeholders(t[p]), `${name}: ${p}`).toEqual(placeholders(p));
      for (const v of Object.values(t)) expect(v.trim(), name).not.toBe("");
    }
  });

  it("the server-text tables have a Chinese and a Spanish entry for the same sentences, with the same placeholders", () => {
    const zh = ZH_API as Record<string, string>;
    const es = ES_API as Record<string, string>;
    expect(Object.keys(zh).length).toBeGreaterThan(300);
    expect(Object.keys(zh).sort()).toEqual(Object.keys(es).sort());
    for (const [k, v] of [...Object.entries(zh), ...Object.entries(es)]) {
      expect(placeholders(v), k).toEqual(placeholders(k));
      expect(v.trim(), k).not.toBe("");
    }
  });

  it("translates by phrase, fills placeholders and falls back to English", () => {
    expect(translate("en", "Settings")).toBe("Settings");
    expect(translate("zh", "Settings")).toBe("设置");
    expect(translate("es", "Block #{n}", { n: "1,234" })).toBe("Bloque #1,234");
    expect(translate("zh", "A phrase with no entry")).toBe("A phrase with no entry");
    expect(tAgo((s, v) => translate("es", s, v), "12 min ago")).toBe("hace 12 min");
    expect(tAgo((s, v) => translate("zh", s, v), "just now")).toBe("刚刚");
  });

  it("translates text that arrives filled in, sentence by sentence", () => {
    // "{n} h ago" is a phrase with a placeholder: the filled-in text is matched back to it.
    expect(translate("zh", "3 h ago")).toBe("3 小时前");
    // Two known sentences in one text are translated one by one; an unknown one stays in English.
    expect(translate("es", "Try again. Unknown sentence here.")).toBe("Intentar de nuevo. Unknown sentence here.");
    expect(translate("zh", "Copied. Copy failed.")).toBe("已复制。复制失败。");
    // A server sentence with a number is matched back to its entry.
    expect(translate("es", "Only the latest 50 rows are shown.")).toBe("Solo se muestran las últimas 50 filas.");
  });

  it("reads the language cookie and rewrites only page requests", () => {
    expect(langFromCookie("zh")).toBe("zh");
    expect(langFromCookie("fr")).toBe("en");
    expect(langFromCookie(undefined)).toBe("en");
    expect(langRewritePath("/", "es")).toBe("/es");
    expect(langRewritePath("/wallet/0xabc", "zh")).toBe("/zh/wallet/0xabc");
    expect(langRewritePath("/api/score/0xabc", "zh")).toBeNull();
    expect(langRewritePath("/robots.txt", "zh")).toBeNull();
    expect(langRewritePath("/pion-logo.svg", "en")).toBeNull();
  });
});
