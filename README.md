# Livewire

Build a power grid and keep every town's lights on. Place power stations, run cables, and keep the grid standing as towns grow and the evening peak hits.

**Play:** https://kieranforde1.github.io/livewire/ (works offline once loaded, and can be added to a phone's home screen)

## How it plays

- You choose where power stations go: drag one from the toolbar onto the map, and it cables itself to a nearby grid. New ones arrive each day: coal early on, then more solar and wind.
- Each kind of station has places it does best. Coal needs water beside it for cooling and has to be more than 2 tiles from a town. Wind does best by hills or on the coast and poorly on flat land inland. Solar wants open land, away from hills and buildings. While you place one, the land is tinted green or red and a label shows the site's rating. Good sites are often far from towns, so long lines become the puzzle.
- Towns grow each morning, then stop for the rest of the day so there's time to plan. Each new home needs a short cable, and a home left without power gives up. After the evening peak, a dashed ring marks where tomorrow's new town will appear.
- Power flows through every cable it can reach, all at once, and splits the way current really does. Shorter routes and thicker cables carry more.
- One strand of cable carries 5 MW. Draw along a cable again to add a strand, up to 3. Busy cables waste power as heat.
- A cable that stays overloaded trips its breaker. Its power moves straight onto the other cables, which can trip too, so one weak line can black out a whole area. Breakers lock for a few seconds, and a cable that trips badly or repeatedly burns out. Press and hold a cable to see what would happen if it failed: which other cables would overload, the order a cascade would trip them in, and which towns would lose power.
- Demand is low overnight, steady in the day, and peaks just after sunset, when solar stops. From the afternoon, a forecast shows tonight's peak against what your grid could make. Get through it with every town lit to earn bonus cable.
- When a grid is short, the towns at the far end of its weakest lines dim first, so you can see where to strengthen it. A town that goes fully dark ends the game.
- Upgrades: more cable, sea and underground cables, interconnectors (long, strong links over anything), surge guards (stop trips at a joint), batteries and extra coal plants.
- Five maps, each with its own terrain and target.

### Money budget (prototype)

A switch on the title screen and in the menu, which applies from your next new game. With it on, nothing arrives for free each day. Power you deliver earns money (60p per MWh), and coal burns 15p of it as fuel for every MWh it makes. Cable costs £4 a tile, or £12 over water or through hills, and each power station has its price on the toolbar (£60 to £90). Erasing or selling gives back half, and undo refunds in full. The daily pick is a £150 grant, an interconnector or surge guards, and holding the evening peak pays money instead of cable.

## Development

No build step: `index.html` and `game.js` are the whole game. Open `index.html` in a browser, or serve the folder.

`tests/bot.js` is a simple player with the same limits as a real one. `node tests/sim.js [days] [runs] [--budget]` plays every map with it headlessly, reports how far it gets against each target, and checks invariants, save/load and speed (needs `npm i playwright`). Add `--budget` to play money-budget games instead of cable games. You can also load `tests/bot.js` in the browser console and call `livewireRun(mapIndex, days)`, or `livewireRun(mapIndex, days, { budget: true })`.

When shipping an update, bump `VERSION` in `sw.js` so installed copies refresh.
