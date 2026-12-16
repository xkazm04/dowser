// @ts-check
// Recorder smoke test over the fixture UI: title card, caption, a ring on a card, a slow click, the map.
//   npm --prefix forge/static/app run dev:fixture      (note the URL it prints)
//   DEMO_URL=http://localhost:5173/ node tools/demo/record.mjs tools/demo/scenes/smoke-fixture.mjs
/** @param {any} d the director from tools/demo/record.mjs */
export default async function (d) {
  const base = process.env.DEMO_URL || 'http://localhost:5173/';
  await d.page.goto(`${base}#inbox`);
  const list = d.page.getByRole('region', { name: 'Proposals' });
  await list.getByRole('listitem').first().waitFor({ timeout: 30000 });
  await d.title('Dowser', 'What should your product do next?', 2500);
  await d.caption('Every card is a proposal backed by quoted evidence from the code', 0);
  await d.highlight(list.getByRole('listitem').first(), 2500);
  await d.click(list.getByRole('listitem').nth(1));
  await d.highlight(d.page.getByRole('region', { name: 'Selected proposal' }), 2500);
  await d.caption('The opportunity map: where the proposals cluster', 0);
  await d.page.goto(`${base}#map`);
  await d.page.getByRole('heading', { name: 'Opportunity map', level: 1 }).waitFor();
  await d.wait(2500);
  await d.uncaption();
}
