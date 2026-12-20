# Natural process rates and setup assumptions

Rates are per independent setup in Java Edition 1.20.1, at 20 game ticks/second and default `randomTickSpeed: 3`. Random-tick and loot rates are averages, not guaranteed outputs. For layout-dependent processes, the table names a **reference cycle** rather than a universal game-mechanic rate. Setup blocks, tools, and harvesting or transport infrastructure are not included in the rate or stress budget. Unspecified loot is excluded and no Looting or Fortune is assumed.

## Crops and plants

| Process | One setup and steady-state assumptions | Output per minute |
| --- | --- | ---: |
| Beetroot | One optimally hydrated plot; 3 age advances, 2/9 chance per random tick. Reserve one seed per harvest to replant. | 0.065 beetroot; 0.112 seeds net |
| Melon | One mature, optimally hydrated stem with 4 available fruit positions, harvesting immediately. Silk Touch for blocks; otherwise average 5 slices. | 0.293 blocks or 1.465 slices |
| Pumpkin | Same stem/fruit spacing as melon, one pumpkin per growth. | 0.293 pumpkins |
| Nether wart | One soul-sand plot; 3 age advances at 1/10 per random tick, reserving 1 of an average 3 wart to replant. | 0.059 wart net |
| Sweet berries | One well-lit bush, picked at age 3. Regrowth from age 1 takes two advances at 1/5 per random tick; average 2.5 berries. | 0.220 berries |
| Glow berries | One cave-vine tip with room below it; 10% growth chance, 11% of new tips fruit. Trim and renew the tip before age exhaustion. | 0.010 berries |
| Cocoa beans | One pod on a jungle log; 2 age advances at 1/5 per random tick. Reserve one of three beans for replanting. | 0.176 beans net |
| Kelp | One submerged tip on suitable substrate, with room to grow. Harvest one new segment per growth (14% chance per random tick); keep a growable tip. | 0.123 kelp |
| Sea pickles | One live coral block with a single submerged pickle; one bone meal grows it to four. Harvest three and reset the colony; reference cycle 1 s. | 180 pickles; consumes 60 bone meal |
| Chorus fruit | One end-stone planting cell, with room for branching. Reference cycle 5 min with 6 fruit and 2 manually collected flowers per plant; uses one flower to replant. | 1.2 fruit; 0.4 flowers gross |
| Vines | One top vine with a clear supported target below; 1/4 chance of an expansion attempt and 1/6 for the downward direction. | 0.037 vines |
| Twisting / weeping vines | One growable head with open space above/below respectively; 10% chance per random tick. Trim and keep a growable head. | 0.088 vines each |
| Red / brown mushrooms | One retained mushroom below light 13 (or on suitable special substrate), with eligible neighbors and below the local spread cap. 1/25 spread attempt per random tick, assuming a successful nearby placement. | Up to 0.035 mushrooms each |

## Trees

These are example production cells, not universal yields: one replanted tree with clearance, logs harvested and leaves allowed to decay or harvested without Fortune. The basic species use an **8-minute reference cycle**, not a claim about mean sapling growth time. Larger variants (such as giant spruce or giant jungle) are not used. Saplings and propagules below are gross output; each cycle uses one planting item except dark oak, which uses four. Mangrove propagules assume hanging propagules are tended and collected. The azalea tree cell consumes one externally supplied azalea and averages 2.22 bone meal per tree (45% success per attempt). It does not model the separate moss plot that supplies azaleas or that plot's bone meal.

| Tree | Reference yield per tree: logs / planting items / sticks / apples | Logs per minute |
| --- | --- | ---: |
| Oak | 5 / 2 / 1 / 0.1 | 0.625 |
| Spruce | 8 / 2 / 1 / — | 1 |
| Birch | 6 / 2 / 1 / — | 0.75 |
| Jungle | 6 / 1 / 1 / — | 0.75 |
| Acacia | 7 / 2 / 1 / — | 0.875 |
| Dark oak (2×2) | 30 / 5 / 3 / 0.5 | 3.75 |
| Mangrove | 12 / 2 / 2 / — | 1.5 |
| Cherry | 8 / 2 / 2 / — | 1 |
| Azalea (10 s reference) | 6 oak logs / — / 1 / — | 36 oak logs |

## Animals

| Process | One setup and steady-state assumptions | Output per minute |
| --- | --- | ---: |
| Cow milking (existing) | One adult cow and one empty bucket per milking; 1 s interaction reference, not an in-game milking cooldown. | 60 milk buckets |
| Sheep shearing | One adult of the selected color with continuously available grass. Standing adult has a 1/1,000 eating chance per tick plus 40 ticks of eating; average 2 wool per shear. | 2.31 wool |
| Mooshroom stew | One adult mooshroom and one bowl per interaction; 1 s reference. | 60 mushroom stews |
| Suspicious stew | One brown mooshroom, fed one eligible small flower before each bowl. 2 s reference for both interactions. The recipe counts stew; flower-specific effects are not tracked. | 30 suspicious stews |
| Beehive | One hive with three bees, flowers nearby, no rain/night downtime. Reference 150 s per bee trip including pollination and 120 s spent in the hive, 5 nectar deliveries per harvest, excluding rare bonus levels. Use one glass bottle or shears per harvest; shears are reusable tools. | 0.24 bottles or 0.72 honeycomb |
| Turtle scute | One nursery slot kept stocked from adult turtle breeding and a separate hatch area. Two seagrass per clutch of 2.5 eggs on average; one scute after 20 min of growth without feeding the hatchling. | 0.05 scutes |
| Froglight | One adult frog of the appropriate variant with a small magma cube delivered every 5 s (reference, includes a supply farm). Temperate → ochre, cold → verdant, warm → pearlescent. | 12 froglights |
| Snow golem snow | One golem in a cold-enough, dry enclosure over a valid snow-supporting block; use a shovel and harvest one replaced snow layer per second (reference). | 60 snowballs |

## Block sources and conversions

| Process | One setup and steady-state assumptions | Output per minute |
| --- | --- | ---: |
| Stone | One Overworld cell where lava flowing down meets water, both sources retained. Silk Touch harvest; assume removal is fast enough for one block per 30-tick lava update. | 40 stone |
| Basalt | One Overworld cell with lava adjacent to blue ice and over soul soil. Harvest and regrowth at one per 30-tick lava update. | 40 basalt |
| Cobbled deepslate | **Not renewable:** no cobbled deepslate generator in vanilla/Create. One supplied deepslate block or equivalent freshly exposed world block per harvest; reference 3 s with a non-Silk-Touch pickaxe or drill. | 20 cobbled deepslate; consumes 20 deepslate |
| Obsidian | One cell fed a fresh lava source per block; water stays available. 10 s reference including diamond pickaxe harvest. | 6 obsidian; consumes 6,000 mB lava |
| Infinite water | One self-refilling 2×2 source and an intake extracting one bucket/s (reference, not a pump capacity claim). | 60,000 mB water |
| Mud | One conversion cell; dispense a water bottle onto dirt, returning the empty glass bottle. Reference 1 s including harvest. | 60 mud and 60 glass bottles |
| Concrete | One hardening cell with a reusable water source and one supplied powder of the chosen color per cycle. Reference 1 s including harvest. | 60 concrete |
| Dripstone water | One water-fed dripstone tip over one cauldron; 45/256 chance per random tick to add a level, empty after three levels. | 51.5 mB water |
| Pointed dripstone | One water-fed stalactite with clearance; ≈1.14% growth attempt per random tick, use only the half that extends the retained stalactite downward. | 0.005 pointed dripstone |
| Copper oxidation | One isolated unwaxed vanilla block/cut variant or Create shingle/tile variant, minimum Manhattan distance five to other copper. Each setup ages one block by one stage. Base 64/1125 chance per random tick, ×0.75 for the first stage. | 0.0375 first stage; 0.05 later stages |
| Budding amethyst | One exposed face of a budding block, four growth events at 1/30 per random tick; Silk Touch harvest of the cluster, or the existing non-Silk-Touch shard recipe. | 0.0073 clusters or 0.0293 shards |

## Mob farms

These are **per-module reference farms**, not `spawnable blocks × fixed rate`. Keep the farm loaded, provide an eligible player or villager where needed, and clear mobs promptly. Competing mobs, simulation distance, local or global mob caps, spawnproofing, player position, biome, individual kills and collection can all change realized throughput. You cannot assume linear scaling when modules share a cap or a kill chamber.

| Farm | One setup and reference throughput | Expected drops per minute |
| --- | --- | ---: |
| Iron golem | One Java panic module (3 villagers with beds and a safely separated zombie), with one valid platform in spawning range and rapid golem removal. Reference 1 golem/40 s given detection cooldown and spawn attempts. Average 4 ingots and 1 poppy. | 6 iron ingots; 1.5 poppies |
| Blaze | One active fortress spawner; player within 16 blocks, clear room for all 4 attempts per activation, move blazes outside the nearby-entity check before the next batch. Average 25 s per cycle and 0.5 rods per player kill. | 4.8 blaze rods |
| Guardian | One monument module with 36 valid submerged spawning cells, a player in range and a fast collection/kill chamber. Reference 1 guardian/5 s, with the rest of the area spawnproofed as needed. Average 1 shard and 0.4 each of crystals and cod; excludes bonus fish loot. | 12 prismarine shards; 4.8 crystals and 4.8 cod |
| Slime | One 16×16 spawning floor below Y=40 in a slime chunk, enough headroom for large slimes, valid player distance and a chamber that kills all splits. Reference 1 large slime/30 s; average 3 splits at each of two stages and 1 slimeball per small slime. | 18 slimeballs |
| Wither skeleton | One 16×16 eligible Nether fortress platform, spawnproofed surroundings, player kills without Looting. Reference 1 wither skeleton/10 s; 2.5% skull chance, average 1 bone and 1/3 coal. | 0.15 skulls; 6 bones; 2 coal |
