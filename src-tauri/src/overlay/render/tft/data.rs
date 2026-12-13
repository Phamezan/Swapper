use super::plan::Panel;
use crate::tft::{self, model::*};
use futures_util::{stream, StreamExt};
use std::sync::mpsc::Sender;

pub(super) enum Update {
    Catalog(Box<Catalog>),
    Guide(String, Option<Comp>),
    Comps(Vec<Comp>),
    Ratings(Vec<AugmentRating>),
    Items(Vec<ItemTier>),
    Icon(String, image::RgbaImage),
    Loaded,
}

impl Panel {
    pub fn receive(&mut self, update: Update) {
        match update {
            Update::Catalog(c) => self.catalog = Some(*c),
            Update::Guide(id, guide) if self.pin.as_ref() == Some(&id) => {
                self.guide = guide;
                if !self.edited {
                    self.restore();
                }
            }
            Update::Guide(..) => (),
            Update::Comps(rows) => {
                self.comps = rows;
                self.comps_loaded = true;
            }
            Update::Ratings(rows) => self.augments = rows,
            Update::Items(rows) => self.items = rows,
            Update::Icon(id, pixels) => {
                self.icons.insert(id, pixels);
            }
            Update::Loaded => self.loaded = true,
        }
    }
}

pub(super) async fn guide(tx: Sender<Update>, id: String) {
    let provider = match id.split_once(':').map(|pair| pair.0) {
        Some("tftacademy") => Some(Source::TftAcademy),
        Some("metatft") => Some(Source::MetaTft),
        Some("tfthandbook") => Some(Source::TftHandbook),
        Some("lacasita") => Some(Source::LaCasita),
        _ => None,
    };
    let comp = match tft::tft_comp_detail(id.clone()).await {
        Ok(Some(comp)) => Some(comp),
        _ => tft::tft_comps(provider)
            .await
            .unwrap_or_default()
            .into_iter()
            .find(|c| c.id == id),
    };
    let _ = tx.send(Update::Guide(id, comp));
}

pub(super) async fn load(tx: Sender<Update>) {
    for (id, bytes) in [
        (
            "MetaTFT",
            include_bytes!("../../../../../public/tft-sources/metatft.png").as_slice(),
        ),
        (
            "La Casita",
            include_bytes!("../../../../../public/tft-sources/lacasita.png").as_slice(),
        ),
        (
            "TFT Handbook",
            include_bytes!("../../../../../public/tft-sources/handbook.png").as_slice(),
        ),
    ] {
        if let Ok(logo) = image::load_from_memory(bytes) {
            let mut pixels = logo.thumbnail_exact(64, 64).to_rgba8();
            for px in pixels.pixels_mut() {
                px.0.swap(0, 2);
            }
            let _ = tx.send(Update::Icon(id.into(), pixels));
        }
    }
    let Ok(catalog) = tft::overlay_catalog().await else {
        let _ = tx.send(Update::Comps(vec![]));
        let _ = tx.send(Update::Loaded);
        return;
    };
    let legends = catalog.legends.clone();
    if tx.send(Update::Catalog(Box::new(catalog))).is_err() {
        return;
    }
    let comps = async {
        let _ = tx.send(Update::Comps(
            tft::tft_comps(None).await.unwrap_or_default(),
        ));
    };
    let ratings = async {
        let (ratings, items) = tokio::join!(tft::tft_augment_ratings(), tft::tft_item_tiers());
        let mut rows = ratings.unwrap_or_default();
        rows.retain(|r| {
            r.tier.is_some() && !legends.contains(&r.augment_api_name.to_ascii_lowercase())
        });
        let _ = tx.send(Update::Ratings(rows));
        let _ = tx.send(Update::Items(items.unwrap_or_default()));
        let _ = tx.send(Update::Loaded);
    };
    tokio::join!(comps, ratings);
}

pub(super) async fn art(tx: Sender<Update>, icons: Vec<(String, String)>) {
    let mut downloads = stream::iter(icons)
        .map(|(id, url)| async move {
            if !url.starts_with("https://assets.tftacademy.com/") {
                return None;
            }
            let path = crate::vault::data_root()
                .ok()?
                .join("tft-cache")
                .join("overlay-icons")
                .join(format!(
                    "{:x}.webp",
                    <sha2::Sha256 as sha2::Digest>::digest(url.as_bytes())
                ));
            let bytes = match std::fs::read(&path) {
                Ok(bytes) => bytes,
                Err(_) => {
                    let bytes = tft::get_bytes(&url).await.ok()?;
                    if image::guess_format(&bytes).is_err() {
                        return None;
                    }
                    if let Some(dir) = path.parent() {
                        if std::fs::create_dir_all(dir).is_ok() {
                            let _ = std::fs::write(path, &bytes);
                        }
                    }
                    bytes
                }
            };
            let mut pixels = image::load_from_memory(&bytes)
                .ok()?
                .thumbnail_exact(64, 64)
                .to_rgba8();
            let trait_mask = url.contains("/traits/");
            for px in pixels.pixels_mut() {
                if trait_mask {
                    px.0[..3].fill(10);
                } else {
                    px.0.swap(0, 2);
                }
            }
            Some(Update::Icon(id, pixels))
        })
        .buffer_unordered(5);
    while let Some(update) = downloads.next().await {
        if let Some(update) = update {
            if tx.send(update).is_err() {
                break;
            }
        }
    }
}
