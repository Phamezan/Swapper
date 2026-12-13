//! GDI+ line icons for the native TFT panel.
use super::{paint::{Canvas, Target, gdi}, *};

pub(super) enum Glyph {
    Brand,
    Academy,
    Exclude,
    Box,
    Heart,
    Die,
    Chart,
    Team,
    Pin,
    Star,
    Bag,
    Crystal,
    Lock,
    Group,
    Glass,
    Up,
    Down,
    Cross,
    Plus,
    Crest,
    Check,
    Gem,
    Back,
    Next,
}

impl Canvas<'_> {
    pub(super) fn glyph(&self, [x, y, w, h]: Box2, kind: Glyph, color: u32) -> Result<(), String> {
        use Glyph::*;
        let d = w.min(h);
        let x = x + self.offset;
        let point = |u: i32, v: i32| PointF {
            X: ((x + (w - d) / 2) as f32 + u as f32 * d as f32 / 24.) * self.scale,
            Y: ((y + (h - d) / 2) as f32 + v as f32 * d as f32 / 24.) * self.scale,
        };
        let paths: &[&[(i32, i32)]] = match kind {
            Brand => &[
                &[
                    (2, 6),
                    (15, 6),
                    (15, 2),
                    (22, 8),
                    (15, 14),
                    (15, 10),
                    (2, 10),
                ],
                &[
                    (22, 14),
                    (9, 14),
                    (9, 10),
                    (2, 16),
                    (9, 22),
                    (9, 18),
                    (22, 18),
                ],
            ],
            Academy => &[
                &[
                    (12, 0),
                    (16, 8),
                    (12, 12),
                    (8, 8),
                    (12, 0),
                    (12, 4),
                    (10, 8),
                    (12, 9),
                    (14, 8),
                    (12, 4),
                ],
                &[
                    (16, 3),
                    (20, 8),
                    (12, 15),
                    (4, 8),
                    (8, 3),
                    (0, 8),
                    (0, 19),
                    (7, 24),
                    (3, 19),
                    (3, 11),
                    (12, 19),
                    (21, 11),
                    (21, 19),
                    (17, 24),
                    (24, 19),
                    (24, 8),
                ],
                &[(5, 16), (9, 19), (7, 20), (5, 19)],
                &[(19, 16), (15, 19), (17, 20), (19, 19)],
            ],
            Exclude => &[&[(4,20),(20,4)]],
            Heart => &[&[(12, 21), (3, 12), (2, 8), (3, 5), (6, 3), (9, 3), (12, 6), (15, 3), (18, 3), (21, 5), (22, 8), (21, 12), (12, 21)]],
            Box => &[
                &[(3, 7), (12, 2), (21, 7), (21, 17), (12, 22), (3, 17), (3, 7), (12, 12), (21, 7)],
                &[(12, 12), (12, 22)], &[(7, 5), (16, 10)],
            ],
            Die => &[
                &[(5, 3), (19, 3), (21, 5), (21, 19), (19, 21), (5, 21), (3, 19), (3, 5), (5, 3)],
                &[(7, 7), (8, 8)], &[(11, 11), (12, 12)], &[(16, 16), (17, 17)],
            ],
            Chart => &[
                &[(3, 3), (3, 21), (22, 21)],
                &[(8, 16), (8, 10)], &[(13, 16), (13, 4)], &[(18, 16), (18, 8)],
            ],
            Team => &[
                &[
                    (12, 2),
                    (21, 7),
                    (21, 17),
                    (12, 22),
                    (3, 17),
                    (3, 7),
                    (12, 2),
                ],
                &[
                    (12, 8),
                    (16, 10),
                    (16, 14),
                    (12, 16),
                    (8, 14),
                    (8, 10),
                    (12, 8),
                ],
            ],
            Group => &[
                &[(6, 21), (7, 16), (10, 13), (14, 13), (17, 16), (18, 21)],
                &[(0, 19), (1, 15), (5, 13), (4, 19)],
                &[(20, 19), (19, 13), (23, 15), (24, 19)],
            ],
            Crystal => &[
                &[(2, 9), (7, 4), (10, 4), (8, 9)],
                &[(10, 9), (12, 4), (14, 9)],
                &[(14, 4), (17, 4), (22, 9), (16, 9)],
                &[(2, 11), (8, 11), (11, 20)],
                &[(10, 11), (14, 11), (12, 20)],
                &[(16, 11), (22, 11), (13, 20)],
            ],
            Lock => &[
                &[(5, 10), (19, 10), (19, 21), (5, 21), (5, 10)],
                &[(8, 10), (8, 6), (10, 3), (14, 3), (16, 6), (16, 10)],
            ],
            Pin => &[
                &[
                    (7, 3),
                    (17, 3),
                    (16, 10),
                    (20, 14),
                    (20, 15),
                    (4, 15),
                    (4, 14),
                    (8, 10),
                    (7, 3),
                ],
                &[(12, 15), (12, 22)],
            ],
            Star => &[&[
                (12, 2),
                (15, 9),
                (22, 10),
                (17, 15),
                (18, 22),
                (12, 18),
                (6, 22),
                (7, 15),
                (2, 10),
                (9, 9),
                (12, 2),
            ]],
            Bag => &[
                &[(22, 2), (21, 7), (12, 17), (7, 13), (17, 3)],
                &[
                    (5, 12),
                    (12, 19),
                    (10, 21),
                    (8, 19),
                    (4, 23),
                    (2, 21),
                    (6, 17),
                    (3, 14),
                ],
            ],
            Glass => &[&[(15, 15), (21, 21)]],
            Up => &[&[(5, 15), (12, 8), (19, 15)]],
            Down => &[&[(5, 9), (12, 16), (19, 9)]],
            Cross => &[&[(5, 5), (19, 19)], &[(5, 19), (19, 5)]],
            Plus => &[&[(12, 5), (12, 19)], &[(5, 12), (19, 12)]],
            Crest => &[
                &[(12, 2), (20, 6), (19, 14), (12, 22), (5, 14), (4, 6), (12, 2)],
                &[(12, 7), (15, 12), (12, 17), (9, 12), (12, 7)],
            ],
            Check => &[&[(4, 12), (9, 17), (20, 6)]],
            Gem => &[
                &[
                    (12, 2),
                    (21, 7),
                    (21, 17),
                    (12, 22),
                    (3, 17),
                    (3, 7),
                    (12, 2),
                ],
                &[(12, 6), (16, 12), (12, 18), (8, 12), (12, 6)],
            ],
            Back => &[&[(15, 5), (8, 12), (15, 19)]],
            Next => &[&[(9, 5), (16, 12), (9, 19)]],
        };
        let s = gdi!(self, gpu => gpu.glyph(kind, paths, point, d as f32 * self.scale, color));
        let g = s.graphics;
        if matches!(kind, Group) {
            for (u, v, size) in [(8, 4, 8), (2, 7, 5), (17, 7, 5)] {
                let a = point(u, v);
                let r = size as f32 * d as f32 * self.scale / 24.;
                s.with_brush(color, |brush| unsafe {
                    GdipFillEllipse(g, brush, a.X, a.Y, r, r)
                })?;
            }
        }
        if matches!(kind, Brand | Academy | Group | Star | Bag | Crystal) {
            for path in paths {
                let pts: Vec<_> = path.iter().map(|&(x, y)| point(x, y)).collect();
                s.with_brush(color, |brush| unsafe {
                    GdipFillPolygon(g, brush, pts.as_ptr(), pts.len() as i32, FillModeAlternate)
                })?;
            }
            return Ok(());
        }
        s.with_pen(
            color,
            (d as f32 * self.scale * 0.085).max(1.45),
            |pen| unsafe {
                GdipSetPenLineJoin(pen, LineJoinRound);
                GdipSetPenLineCap197819(pen, LineCapRound, LineCapRound, DashCapRound);
                if matches!(kind, Exclude) {
                    let a = point(2, 2);
                    let sz = 20. * d as f32 * self.scale / 24.;
                    GdipDrawEllipse(g, pen, a.X, a.Y, sz, sz);
                }
                if matches!(kind, Glass) {
                    let a = point(3, 3);
                    let sz = 14. * d as f32 * self.scale / 24.;
                    GdipDrawEllipse(g, pen, a.X, a.Y, sz, sz);
                }
                for path in paths {
                    let pts: Vec<_> = path.iter().map(|&(x, y)| point(x, y)).collect();
                    let result = GdipDrawLines(g, pen, pts.as_ptr(), pts.len() as i32);
                    if result != gp::Ok {
                        return result;
                    }
                }
                gp::Ok
            },
        )
    }
}
