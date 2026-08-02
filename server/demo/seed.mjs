import { db, FieldValue } from "../lib/firebaseAdmin.mjs";
import { createAuction, publishAuction } from "../lib/auctionAdmin.mjs";
import { resolveOrCreateCustomerByPhone } from "../lib/customers.mjs";

// Local demo-mode seed data. Every auction created here has demo: true (per
// database/firestore-collections.md) so it can never be confused with a real pawnshop lot, and
// every customer is a clearly fake Botswana number. Run with `node demo/seed.mjs` from `server/`
// against the Firestore emulator (see demo/README.md) — never against production.

const actor = { source: "automated_process", uid: "demo-seed-script" };

const now = Date.now();
const minutes = (n) => new Date(now + n * 60 * 1000).toISOString();
const hours = (n) => new Date(now + n * 60 * 60 * 1000).toISOString();
const days = (n) => new Date(now + n * 24 * 60 * 60 * 1000).toISOString();

const auctionsToSeed = [
  {
    title: "Sony PlayStation 5 Console - Disc Edition",
    description:
      "Complete PS5 disc console with one DualSense controller, HDMI cable and power cable. Boots straight to the home screen.",
    conditionSummary: "Light use, minor scuffing on the top vents, no disc drive faults.",
    category: "electronics",
    branch: "Gaborone Main",
    images: [],
    videoUrl: null,
    startingPrice: 1200,
    minIncrement: 50,
    reserveEnabled: false,
    reservePrice: null,
    openAt: minutes(-20),
    closeAt: minutes(4),
    antiSniping: { enabled: true, triggerWindowSeconds: 60, extensionSeconds: 60, maxCumulativeExtensionSeconds: 300, notifyOnExtension: true },
    demo: true
  },
  {
    title: "Yamaha PSR-E373 61-Key Portable Keyboard",
    description: "61-key touch-sensitive keyboard with matching stand and sustain pedal, original box included.",
    conditionSummary: "Very good condition, all keys respond correctly, minor scratches on the stand.",
    category: "musical_instruments",
    branch: "Tlokweng",
    images: [],
    videoUrl: null,
    startingPrice: 850,
    minIncrement: 50,
    reserveEnabled: true,
    reservePrice: 1400,
    openAt: minutes(-15),
    closeAt: minutes(7),
    antiSniping: { enabled: true, triggerWindowSeconds: 60, extensionSeconds: 90, maxCumulativeExtensionSeconds: 600, notifyOnExtension: true },
    demo: true
  },
  {
    title: "DeWalt Angle Grinder and Accessories Set",
    description: "DeWalt 115mm corded angle grinder with a set of cutting and grinding discs.",
    conditionSummary: "Used, tested and running well, guard and handle intact.",
    category: "tools",
    branch: "Gaborone Main",
    images: [],
    videoUrl: null,
    startingPrice: 300,
    minIncrement: 25,
    reserveEnabled: false,
    reservePrice: null,
    openAt: minutes(-10),
    closeAt: minutes(9),
    antiSniping: { enabled: true, triggerWindowSeconds: 90, extensionSeconds: 90, maxCumulativeExtensionSeconds: 450, notifyOnExtension: true },
    demo: true
  },
  {
    title: "Samsung 55-Inch QLED Smart TV",
    description: "Samsung 55 inch QLED 4K Smart TV with wall mount bracket, remote and power cable.",
    conditionSummary: "Excellent condition, screen free of dead pixels, tested for 24 hours before listing.",
    category: "electronics",
    branch: "Gaborone Main",
    images: [],
    videoUrl: null,
    startingPrice: 2200,
    minIncrement: 100,
    reserveEnabled: true,
    reservePrice: 3200,
    openAt: hours(-3),
    closeAt: hours(12),
    antiSniping: { enabled: true, triggerWindowSeconds: 120, extensionSeconds: 120, maxCumulativeExtensionSeconds: 1800, notifyOnExtension: true },
    demo: true
  },
  {
    title: "HP Pavilion Laptop, Core i5, 8GB RAM",
    description: "HP Pavilion 15-inch laptop, Intel Core i5, 8GB RAM, 256GB SSD, charger included.",
    conditionSummary: "Good condition, battery holds a reasonable charge, keyboard and screen free of damage.",
    category: "electronics",
    branch: "Tlokweng",
    images: [],
    videoUrl: null,
    startingPrice: 1800,
    minIncrement: 100,
    reserveEnabled: true,
    reservePrice: 2600,
    openAt: hours(-5),
    closeAt: days(1),
    antiSniping: { enabled: true, triggerWindowSeconds: 120, extensionSeconds: 120, maxCumulativeExtensionSeconds: 1800, notifyOnExtension: true },
    demo: true
  },
  {
    title: "9ct Gold Wedding Band Pair",
    description: "Matching his-and-hers 9 carat gold wedding bands, hallmarked, combined weight approximately 6.8g.",
    conditionSummary: "Good pre-owned condition, light surface wear consistent with age.",
    category: "jewellery",
    branch: "Gaborone Main",
    images: [],
    videoUrl: null,
    startingPrice: 650,
    minIncrement: 50,
    reserveEnabled: true,
    reservePrice: 950,
    openAt: hours(-2),
    closeAt: days(2),
    antiSniping: { enabled: false },
    demo: true
  },
  {
    title: "Bosch Cordless Drill Combo Kit",
    description: "Bosch 18V cordless drill/driver and impact driver combo kit with two batteries, charger and carry case.",
    conditionSummary: "Used, fully functional, batteries hold charge, minor case wear.",
    category: "tools",
    branch: "Tlokweng",
    images: [],
    videoUrl: null,
    startingPrice: 400,
    minIncrement: 25,
    reserveEnabled: false,
    reservePrice: null,
    openAt: hours(-1),
    closeAt: days(3),
    antiSniping: { enabled: true, triggerWindowSeconds: 120, extensionSeconds: 120, maxCumulativeExtensionSeconds: 1800, notifyOnExtension: true },
    demo: true
  },
  {
    title: "Citizen Eco-Drive Men's Watch",
    description: "Citizen Eco-Drive stainless steel men's watch, solar powered, with the original link bracelet.",
    conditionSummary: "Good condition, keeps accurate time, minor scratches on the case back.",
    category: "jewellery",
    branch: "Tlokweng",
    images: [],
    videoUrl: null,
    startingPrice: 500,
    minIncrement: 25,
    reserveEnabled: false,
    reservePrice: null,
    openAt: hours(-4),
    closeAt: days(5),
    antiSniping: { enabled: false },
    demo: true
  }
];

const customersToSeed = [
  { phone: "+267 71 234 567", fullName: "Demo Customer - Kagiso M.", suspended: false },
  { phone: "+267 72 345 678", fullName: "Demo Customer - Boitumelo S.", suspended: false },
  { phone: "+267 73 456 789", fullName: "Demo Customer - Tumelo K.", suspended: true }
];

async function seedAuctions() {
  const results = [];
  for (const input of auctionsToSeed) {
    const created = await createAuction(input, actor);
    const published = await publishAuction(created.id, actor);
    results.push({ id: created.id, auctionNumber: created.auctionNumber, title: created.title, status: published.status, closeAt: input.closeAt });
  }
  return results;
}

async function seedCustomers() {
  const results = [];
  for (const entry of customersToSeed) {
    const customer = await resolveOrCreateCustomerByPhone(entry.phone, { source: "demo_seed", displayNameHint: entry.fullName });
    if (entry.suspended && customer.accountStatus !== "suspended") {
      await db.collection("customers").doc(customer.id).update({
        accountStatus: "suspended",
        adminNotes: FieldValue.arrayUnion({ text: "Seeded as suspended for demo-mode testing.", byUid: "demo-seed-script", createdAt: new Date().toISOString() }),
        updatedAt: FieldValue.serverTimestamp()
      });
    }
    results.push({ id: customer.id, phone: entry.phone, fullName: entry.fullName, suspended: entry.suspended });
  }
  return results;
}

async function main() {
  console.log("Seeding demo auctions and customers (demo: true, never real data)...\n");

  const auctions = await seedAuctions();
  console.log(`Created and published ${auctions.length} demo auctions:`);
  for (const a of auctions) {
    console.log(`  ${a.auctionNumber}  ${a.title}  [${a.status}]  closes ${a.closeAt}`);
  }

  console.log("");
  const customers = await seedCustomers();
  console.log(`Seeded ${customers.length} demo customers:`);
  for (const c of customers) {
    console.log(`  ${c.phone}  ${c.fullName}${c.suspended ? "  [accountStatus: suspended]" : ""}`);
  }

  console.log("\nDone. All records above are demo-flagged (demo: true / clearly fake numbers) and must never be treated as real customer or pawnshop data.");
  process.exit(0);
}

main().catch((error) => {
  console.error("Demo seed failed:", error);
  process.exit(1);
});
