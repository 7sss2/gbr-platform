import { assertEquals } from "jsr:@std/assert";
import { addMissing, checkField, linkTargets, numbersIn } from "./lib/translations.ts";

Deno.test("numbersIn finds every digit run", () => {
  assertEquals(numbersIn("9.58 seconds in 2009"), ["2009", "58", "9"]);
});

Deno.test("a faithful translation has no problems", () => {
  assertEquals(checkField("title", "9.58 seconds", "9,58 секунды"), []);
});

Deno.test("a changed number is reported", () => {
  assertEquals(checkField("title", "307 metres", "370 метров"), [{ field: "title", issue: "numbers lost: 307" }]);
});

Deno.test("a repeated number must stay repeated", () => {
  assertEquals(checkField("t", "7 and 7", "7 и").length, 1);
});

Deno.test("missing and empty translations are reported", () => {
  assertEquals(checkField("t", "A", undefined), [{ field: "t", issue: "missing" }]);
  assertEquals(checkField("t", "A", " "), [{ field: "t", issue: "empty" }]);
  assertEquals(checkField("t", "", ""), []);
});

Deno.test("link targets must stay the same", () => {
  assertEquals(linkTargets("[a](https://x.org) [b](mailto:y@z)"), ["https://x.org", "mailto:y@z"]);
  assertEquals(checkField("b", "[a](https://x.org)", "[а](https://y.org)")[0].issue, "links changed");
});

Deno.test("addMissing never overwrites text already there", () => {
  assertEquals(addMissing({ en: "A", ru: "Правка" }, { ru: "Перевод", fr: "Trad" }), {
    value: { en: "A", ru: "Правка", fr: "Trad" },
    changed: true,
  });
  assertEquals(addMissing({ en: "A", ru: "Б" }, { ru: "В", fr: "" }).changed, false);
});
