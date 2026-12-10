import test from "node:test";
import assert from "node:assert/strict";
import { injectRestricted, RESTRICTED_CSS } from "../src/main/restricted.mjs";
import { setRestricted, restrictedOfElement, parseElements } from "../src/main/jsxSource.mjs";

const H = `<html><head><title>x</title></head><body><script type="text/babel">
import { Uu5Elements } from "uu5g05";
function Page() {
  return (
    <Uu5Elements.Grid>
      <Uu5Elements.Text>Public</Uu5Elements.Text>
      <Uu5Elements.Box>
        <Uu5Elements.Text>Grades</Uu5Elements.Text>
      </Uu5Elements.Box>
    </Uu5Elements.Grid>
  );
}
</script></body></html>`;
const box = parseElements(H).findIndex((e) => e.name === "Uu5Elements.Box");

test("the style of the mark goes into the head of a served screen", () => {
  const out = injectRestricted(H);
  assert.ok(out.indexOf("data-uu5mock-restricted-style") < out.indexOf("</head>"));
  assert.ok(RESTRICTED_CSS.includes('[data-uu5mock-restricted=""]::before{content:"Po přihlášení"}'));
});

test("a component is wrapped in a marked div, indented, and the wrapper is found from it or from itself", () => {
  const r = setRestricted(H, box, "Jen pro studenty");
  assert.ok(r.html.includes('      <div data-uu5mock-restricted="Jen pro studenty">\n        <Uu5Elements.Box>\n          <Uu5Elements.Text>Grades</Uu5Elements.Text>\n        </Uu5Elements.Box>\n      </div>'));
  assert.deepEqual(restrictedOfElement(r.html, box + 1), { ordinal: box, access: "Jen pro studenty" });
  assert.deepEqual(restrictedOfElement(r.html, box), { ordinal: box, access: "Jen pro studenty" });
  assert.equal(restrictedOfElement(H, box), null);
});

test("for whom changes on the wrapper, and taking the mark away gives the file back", () => {
  const a = setRestricted(H, box, "");
  assert.ok(a.html.includes('<div data-uu5mock-restricted="">'));
  const b = setRestricted(a.html, box + 1, "Učitelé");
  assert.ok(b.html.includes('data-uu5mock-restricted="Učitelé"') && !b.html.includes('restricted=""'));
  assert.equal(setRestricted(b.html, box + 1, null).html, H);
  assert.equal(setRestricted(H, box, null).html, H); // not marked: nothing to take away
});
