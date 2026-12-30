import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  isOtherLanguage,
  languageOfWords,
  languageOfAlbum,
  languageOfRelease,
  languageOfTitle,
  preferredLanguage,
} from "../../lib/language.ts";

test("a title's writing system or dub words give its language, and nothing else guesses", () => {
  assert.equal(languageOfTitle("レット・イット・ゴー"), "ja");
  assert.equal(languageOfTitle("私ときどきレッサーパンダ"), "ja");
  assert.equal(languageOfTitle("青春養成記"), "zh");
  assert.equal(languageOfTitle("Pocahontas (Banda sonora en Español)"), "es");
  assert.equal(languageOfTitle("Pocahontas (Eredeti filmzene magyarul)"), "hu");
  assert.equal(languageOfTitle("Pocahontas"), null);
  assert.equal(languageOfTitle("Let It Go"), null);
});

test("a release falls back to its track titles, then the one country it was sold in", () => {
  assert.equal(
    languageOfRelease({
      title: "Frozen",
      tracks: [{ title: "雪だるまつくろう" }, { title: "生まれてはじめて" }],
    }),
    "ja",
  );
  assert.equal(languageOfRelease({ title: "Pocahontas", country: ["Spain"] }), "es");
  assert.equal(languageOfRelease({ title: "Pocahontas", country: ["US", "Spain"] }), null);
  assert.equal(languageOfRelease({ title: "Pocahontas", country: ["[Worldwide]"] }), null);
  assert.equal(
    languageOfAlbum({ title: "Pocahontas", releases: [{ country: ["Hungary"] }, { country: [] }] }),
    "hu",
  );
});

test("the server's language comes from AURRAL_LANGUAGE, else English", () => {
  assert.equal(preferredLanguage(undefined), "en");
  assert.equal(preferredLanguage("ES"), "es");
  assert.equal(preferredLanguage("klingon"), "en");
  assert.equal(isOtherLanguage("レット・イット・ゴー", "en"), true);
  assert.equal(isOtherLanguage("Let It Go", "en"), false);
  assert.equal(isOtherLanguage("レット・イット・ゴー", "ja"), false);
});

test("a worldwide release's song titles give away a dub's language", () => {
  const titles = [
    "Gloria y riqueza",
    "El barco en el mar",
    "Como el ritmo del tambor",
    "Colores en el viento",
    "Mi destino es el río",
  ];
  assert.equal(languageOfWords(titles), "es");
  assert.equal(
    languageOfRelease({
      title: "Pocahontas",
      country: ["[Worldwide]"],
      tracks: titles.map((title) => ({ title })),
    }),
    "es",
  );
  assert.equal(languageOfWords(["Savages", "Farewell", "Execution"]), null);
  assert.equal(
    languageOfWords([
      "Colors of the Wind",
      "If I Never Knew You",
      "The Virginia Company",
      "Mine, Mine, Mine",
      "Listen with Your Heart",
    ]),
    "en",
  );
  // Most releases decide an album with one odd edition.
  assert.equal(
    languageOfAlbum({
      title: "Pocahontas",
      releases: [{ country: ["Spain"] }, { country: ["Spain"] }, { country: ["Hong Kong"] }],
    }),
    "es",
  );
});
