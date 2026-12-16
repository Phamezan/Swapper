# TFT vision fixtures

`augment-offer-1.webp` through `augment-offer-3.webp` are isolated name-free card crops from the R30-D2 Doop reference. `augment-carries.webp` contains 20 TFT Academy champion portraits for replay. `augment_choice_replay` composites the three offers at each game resolution and runs title OCR before painting the strips and hover grid.

`live-xp-2121.png` and `live-title-2292.png` retain only the XP digits and one champion title from the recorded match `00001797414609626356`.

`corpus/` is a labelled, offline match sequence. The shop pixels come from the isolated `shop.png` reference. The sequence moves card titles, clears a purchased slot and reconstructs numeric gold changes to exercise roll and buy inference. The buy itself comes from `log.buys` (age in ms of each log line) in `decision.json`. The round label and bench grid are synthetic. Frames 8 to 13 are a buy whose log line arrives late, a drag (only the level and XP fields remain, as when the sell panel covers the cards) and the sell that follows: the buy must be applied before the sell. The board and panel tests use the tight Cheat Code III crops. They reuse the surrounding pixels and composite bundled tier art for one to three augments: downwards in the popup, and as a centred row on the board. `cheat-row-gold.png` is the gold icon from a 2560×1440 game. `round-*.png` are the stage bar of real games (140×40 at 1132 tall, from x 770 of 2000); the label sits further right in stage 1.

The two unrelated art fixtures are TFT Academy's [Pandora's Items](https://assets.tftacademy.com/augments/DA_PandorasItemsIIPlus.webp) and [Pentakill Prismatic Tour](https://assets.tftacademy.com/augments/DA_19_PentakillPrismaticTour.webp).

Run the bundled contact sheets with `cargo test --manifest-path src-tauri/Cargo.toml --lib corpus_replay -- --ignored --nocapture`. Set `SWAPPER_TFT_CORPUS` to a recorded timestamp folder to replay ordinary gameplay instead. The command prints the output folder with `report.json` and one PNG per sample. Replay comparison reports differences between recorded and current detector decisions. Recorded decisions are useful context for reviewing the images.
