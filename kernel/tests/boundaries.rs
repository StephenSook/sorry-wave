//! The shared approach-leg boundary fixture, kernel/fixtures/boundaries.json, run through the
//! Rust kernel. kernel/boundaries.test.ts runs the same file through the Python bake's
//! `place_leg`, so the two implementations are held to one table of answers.
//!
//! The kernel has no JSON dependency, so this file carries a small parser for the subset the
//! fixture uses: objects, arrays, strings without escapes, numbers, and null.

use sorry_kernel::Kernel;

#[derive(Debug)]
enum Json {
    Null,
    Num(f64),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

impl Json {
    fn get(&self, key: &str) -> &Json {
        match self {
            Json::Obj(fields) => {
                &fields.iter().find(|(k, _)| k == key).unwrap_or_else(|| panic!("no {key}")).1
            }
            other => panic!("{key} looked up in {other:?}"),
        }
    }
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while self.i < self.s.len() && self.s[self.i].is_ascii_whitespace() {
            self.i += 1;
        }
    }

    fn eat(&mut self, c: u8) {
        self.ws();
        assert_eq!(self.s[self.i] as char, c as char, "at byte {}", self.i);
        self.i += 1;
    }

    fn peek(&mut self) -> u8 {
        self.ws();
        self.s[self.i]
    }

    fn string(&mut self) -> String {
        self.eat(b'"');
        let start = self.i;
        while self.s[self.i] != b'"' {
            assert_ne!(self.s[self.i], b'\\', "escapes are not supported");
            self.i += 1;
        }
        let out = std::str::from_utf8(&self.s[start..self.i]).unwrap().to_string();
        self.i += 1;
        out
    }

    fn value(&mut self) -> Json {
        match self.peek() {
            b'{' => {
                self.eat(b'{');
                let mut fields = Vec::new();
                if self.peek() == b'}' {
                    self.eat(b'}');
                    return Json::Obj(fields);
                }
                loop {
                    let key = self.string();
                    self.eat(b':');
                    fields.push((key, self.value()));
                    if self.peek() == b',' {
                        self.eat(b',');
                    } else {
                        self.eat(b'}');
                        return Json::Obj(fields);
                    }
                }
            }
            b'[' => {
                self.eat(b'[');
                let mut items = Vec::new();
                if self.peek() == b']' {
                    self.eat(b']');
                    return Json::Arr(items);
                }
                loop {
                    items.push(self.value());
                    if self.peek() == b',' {
                        self.eat(b',');
                    } else {
                        self.eat(b']');
                        return Json::Arr(items);
                    }
                }
            }
            b'"' => Json::Str(self.string()),
            b'n' => {
                assert_eq!(&self.s[self.i..self.i + 4], b"null");
                self.i += 4;
                Json::Null
            }
            _ => {
                let start = self.i;
                while self.i < self.s.len() && b"+-.eE0123456789".contains(&self.s[self.i]) {
                    self.i += 1;
                }
                let text = std::str::from_utf8(&self.s[start..self.i]).unwrap();
                Json::Num(text.parse().unwrap_or_else(|_| panic!("bad number {text:?}")))
            }
        }
    }
}

fn parse(text: &str) -> Json {
    let mut p = Parser { s: text.as_bytes(), i: 0 };
    let v = p.value();
    p.ws();
    assert_eq!(p.i, p.s.len(), "trailing bytes after the JSON value");
    v
}

fn num(v: &Json) -> f64 {
    match v {
        Json::Num(n) => *n,
        other => panic!("expected a number, got {other:?}"),
    }
}

#[test]
fn shared_boundary_fixture_matches_the_kernel() {
    let fixture = parse(include_str!("../fixtures/boundaries.json"));
    let Json::Arr(cases) = fixture.get("cases") else { panic!("cases is not an array") };
    // Not vacuous: the fixture holds every case written into it.
    assert!(cases.len() >= 22, "only {} cases", cases.len());
    let mut failures = Vec::new();
    for case in cases {
        let Json::Str(name) = case.get("name") else { panic!("case without a name") };
        let Json::Arr(legs) = case.get("legs") else { panic!("{name}: legs") };
        // The kernel takes f32 bearings and an f32 heading, exactly as the host passes them.
        let bearings: Vec<f32> = legs.iter().map(|b| num(b) as f32).collect();
        let heading = num(case.get("heading")) as f32;
        let want = match case.get("leg") {
            Json::Null => -1,
            v => num(v) as i32,
        };
        let mut k = Kernel::new();
        let bytes: Vec<u8> = bearings.iter().flat_map(|b| b.to_le_bytes()).collect();
        assert_eq!(k.legs_load(&bytes, bearings.len() as u32), bearings.len() as i32, "{name}");
        let got = k.leg_for_heading(heading);
        if got != want {
            failures.push(format!("{name}: kernel {got}, fixture {want}"));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
