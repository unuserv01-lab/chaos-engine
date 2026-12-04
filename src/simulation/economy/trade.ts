import type { Faction, Resource, Village, WorldEvent, WorldState } from "../../core/types";
import type { SeededRandom } from "../../core/seed";
import { RESOURCES, shortageThreshold, stockCap } from "./economySystem";
import { priceOf, referenceStock } from "./pricing";

/**
 * Trade (Tahap B, Agent B5, 3 Des 2026) — inter-village trade.
 *
 * When village A has a surplus of resource X and village B lacks X, A
 * sells to B: transfer min(surplus, deficit, 10) units at the buyer's
 * market price, gold moving between the villages' faction treasuries.
 *
 * SURPLUS / DEFICIT (per village, per resource, from the economy's own
 * numbers — no new thresholds invented):
 *   - deficit: stock < shortageThreshold(resource, population) (the
 *     economy's shortage line: food 30, others 2 days of demand, min 5).
 *   - surplus: stock > surplusThreshold = max(referenceStock, threshold),
 *     i.e. above the pricing "normal" level (5 days of demand). Taking
 *     the max makes surplus and deficit mutually exclusive by
 *     construction — a village can never be both seller and buyer of the
 *     same resource in one call. That matters at tiny populations, where
 *     the food reference stock (5 days of demand) can fall below the
 *     fixed shortage threshold of 30.
 *
 * PRICE: priceOf(resource, buyer stock, buyer population) — the scarcity
 * price at the BUYER's market, so the price rises exactly when the buyer
 * is scarce (and is the base price when the buyer sits at normal stock).
 * The TRADE event carries both the per-unit price and the total cost
 * (cost = amount x price, rounded to cents).
 *
 * GOLD: gold moves between faction treasuries, never minted. The faction
 * that trades for a village is its highest-influence faction
 * (tradingFaction) — influence moves under politics, so the dominant
 * faction represents the village at market. If the buyer cannot afford
 * the full amount, the transfer is limited to what it can pay
 * (floor(treasury / price); §12.2); if it can afford nothing, no trade
 * happens for that resource. Total treasury is conserved exactly (same
 * cost subtracted and added).
 *
 * GOLD IS NOT A TRADED GOOD: gold is the payment medium (priceOf("gold")
 * is always 1) and the treasuries ARE the villages' gold, so trading
 * village gold stock for treasury gold would be circular. The 7 other
 * resources trade.
 *
 * ORDER / DETERMINISM: seller villages in id order, buyer villages in id
 * order, resources in RESOURCES order (minus gold). Stocks and treasuries
 * are re-read fresh for every (pair, resource), so a trade earlier in
 * the call is visible to later ones. No randomness is used at all — the
 * rng parameter exists only for the standard simulateX(world, rng, emit)
 * signature and is intentionally unused (prefixed `_`, per tsconfig
 * noUnusedParameters). Same world + same day = same trades.
 *
 * CAP: at most MAX_TRADE_PER_RESOURCE_PER_DAY units of one resource per
 * village pair per call; the engine calls this once per day, so the cap
 * is per day in production (§12.2). The buyer's receipt is also clamped
 * to its warehouse cap (stockCap), so trade can never overflow storage.
 */

/** Max units of one resource traded between one village pair per call
 * (= per day in production). Frozen by §12.2. */
export const MAX_TRADE_PER_RESOURCE_PER_DAY = 10;

/** Resources that can be traded — every resource except gold, the
 * payment medium (see module doc). */
export const TRADEABLE_RESOURCES: Resource[] = RESOURCES.filter(
  (r) => r !== "gold",
);

function countLiving(world: WorldState, villageId: string): number {
  let n = 0;
  for (const npc of world.npcs) {
    if (npc.alive && npc.villageId === villageId) n++;
  }
  return n;
}

function makeEvent(
  world: WorldState,
  type: string,
  fields: {
    locationId?: string;
    data?: Record<string, string | number | boolean>;
    consequences?: string[];
  },
): WorldEvent {
  const id = `event_${String(world.nextEventNumber++).padStart(6, "0")}`;
  const event: WorldEvent = {
    id,
    day: world.day,
    type,
    data: fields.data ?? {},
    consequences: fields.consequences ?? [],
  };
  if (fields.locationId !== undefined) event.locationId = fields.locationId;
  return event;
}

/**
 * Stock above which a village can sell `resource`: the higher of the
 * pricing "normal" level (5 days of demand) and the shortage threshold.
 * Pure read.
 */
export function surplusThreshold(resource: Resource, population: number): number {
  return Math.max(
    referenceStock(resource, population),
    shortageThreshold(resource, population),
  );
}

/**
 * The faction that trades on behalf of a village: the highest-influence
 * faction whose home is that village (ties: first in world.factions
 * order). Returns undefined when no faction calls the village home — a
 * village with no faction cannot pay, so it cannot trade.
 */
export function tradingFaction(
  world: WorldState,
  villageId: string,
): Faction | undefined {
  let best: Faction | undefined;
  for (const faction of world.factions) {
    if (faction.villageId !== villageId) continue;
    if (best === undefined || faction.influence > best.influence) {
      best = faction;
    }
  }
  return best;
}

export interface TradeAssessment {
  tradable: boolean;
  amount: number;
  price: number;
  cost: number;
  sellerFaction?: Faction;
  buyerFaction?: Faction;
}

const NOT_TRADABLE: TradeAssessment = {
  tradable: false,
  amount: 0,
  price: 0,
  cost: 0,
};

/**
 * Pure read: what would `seller` sell to `buyer` for `resource` right
 * now? Computes the amount from live stocks (surplus, deficit, daily
 * cap, warehouse room) and the buyer's ability to pay, at the buyer's
 * market price. Returns tradable: false when anything blocks the trade
 * (same village, no deficit, no surplus, buyer cannot afford even 1
 * unit, either village has no trading faction). No mutation, no rng.
 */
export function assessTrade(
  world: WorldState,
  seller: Village,
  buyer: Village,
  resource: Resource,
): TradeAssessment {
  if (seller.id === buyer.id) return NOT_TRADABLE;
  const sellerFaction = tradingFaction(world, seller.id);
  const buyerFaction = tradingFaction(world, buyer.id);
  if (sellerFaction === undefined || buyerFaction === undefined) {
    return NOT_TRADABLE;
  }
  const buyerPop = countLiving(world, buyer.id);
  const sellerPop = countLiving(world, seller.id);
  const deficit =
    shortageThreshold(resource, buyerPop) - buyer.stock[resource];
  if (deficit <= 0) return NOT_TRADABLE;
  const surplus =
    seller.stock[resource] - surplusThreshold(resource, sellerPop);
  if (surplus <= 0) return NOT_TRADABLE;
  const price = priceOf(resource, buyer.stock[resource], buyerPop);
  if (price <= 0) return NOT_TRADABLE;
  const affordable = Math.floor(buyerFaction.treasury / price);
  const amount = Math.floor(
    Math.min(
      surplus,
      deficit,
      MAX_TRADE_PER_RESOURCE_PER_DAY,
      stockCap(buyer) - buyer.stock[resource],
      affordable,
    ),
  );
  if (amount <= 0) return NOT_TRADABLE;
  const cost = Math.round(amount * price * 100) / 100;
  return { tradable: true, amount, price, cost, sellerFaction, buyerFaction };
}

/**
 * One day of inter-village trade, in fixed order: seller villages by id,
 * buyer villages by id, resources in RESOURCES order (minus gold). Each
 * trade moves stock seller -> buyer, gold buyer faction -> seller faction
 * (same cost both sides: total treasury conserved), and emits one TRADE
 * event (locationId = buyer village, data {resource, amount, price,
 * cost, from, to, buyerFaction, sellerFaction}). The engine calls this
 * once per day, so the per-pair daily cap holds.
 */
export function simulateTrade(
  world: WorldState,
  _rng: SeededRandom,
  emit: (event: WorldEvent) => void,
): void {
  const villages = [...world.villages].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  for (const seller of villages) {
    for (const buyer of villages) {
      if (buyer.id === seller.id) continue;
      for (const resource of TRADEABLE_RESOURCES) {
        const assessment = assessTrade(world, seller, buyer, resource);
        if (
          !assessment.tradable ||
          assessment.sellerFaction === undefined ||
          assessment.buyerFaction === undefined
        ) {
          continue;
        }
        const { amount, price, cost, sellerFaction, buyerFaction } = assessment;
        seller.stock[resource] -= amount;
        buyer.stock[resource] += amount;
        buyerFaction.treasury -= cost;
        sellerFaction.treasury += cost;
        emit(
          makeEvent(world, "TRADE", {
            locationId: buyer.id,
            data: {
              resource,
              amount,
              price,
              cost,
              from: seller.id,
              to: buyer.id,
              buyerFaction: buyerFaction.id,
              sellerFaction: sellerFaction.id,
            },
            consequences: ["stock_shift", "treasury_shift"],
          }),
        );
      }
    }
  }
}
