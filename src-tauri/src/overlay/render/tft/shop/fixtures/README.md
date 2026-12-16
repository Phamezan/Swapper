# TFT vision fixtures

`corpus/` is a labelled, offline match sequence. The shop pixels come from the isolated `shop.png` reference. The sequence moves card titles, clears a purchased slot and reconstructs numeric gold changes to exercise roll and buy inference. The buy itself comes from `log.purchases` in `decision.json`. The round label and bench grid are synthetic. The last frame is a drag state: only the level and XP fields remain, as when the sell panel covers the cards. The board and panel tests use the tight Cheat Code III crops. They reuse the surrounding pixels and composite bundled tier art at three vertical offsets. The first offset is calibrated from the reference crops.

The two unrelated art fixtures are TFT Academy's [Pandora's Items](https://assets.tftacademy.com/augments/DA_PandorasItemsIIPlus.webp) and [Pentakill Prismatic Tour](https://assets.tftacademy.com/augments/DA_19_PentakillPrismaticTour.webp).

Run the bundled contact sheets with `cargo test --manifest-path src-tauri/Cargo.toml --lib corpus_replay -- --ignored --nocapture`. Set `SWAPPER_TFT_CORPUS` to a recorded timestamp folder to replay ordinary gameplay instead. The command prints the output folder with `report.json` and one PNG per sample. Replay comparison reports differences between recorded and current detector decisions. Recorded decisions are useful context for reviewing the images.
