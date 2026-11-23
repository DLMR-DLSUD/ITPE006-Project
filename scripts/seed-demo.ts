/**
 * Synthetic ticket/conversation generator for the dashboard.
 *   npm run seed            → 80 conversations over the last 14 days
 *   COUNT=200 npm run seed
 * Demo users are created automatically on first start (password Demo@1234).
 */
async function main() {
  const { generateSynthetic } = await import("../src/lib/synthetic");
  const { read } = await import("../src/lib/store");
  const n = generateSynthetic(Number(process.env.COUNT ?? 80), 14, Date.now() % 100000);
  const totals = read((db) => ({ users: Object.keys(db.users).length, conversations: Object.keys(db.conversations).length, tickets: db.tickets.length }));
  console.log(`Generated ${n} synthetic conversations →`, totals);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
