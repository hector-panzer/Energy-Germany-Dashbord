#!/usr/bin/env python3
"""Import und Export nach Energieträger für den Reiter „Import/Export“.

Strom lässt sich physikalisch keinem Kraftwerk zuordnen. Das Skript schätzt deshalb mit
der Durchschnittsmix-Methode (wie z. B. Electricity Maps):

  * Import aus einem Nachbarland  = physikalischer Fluss nach DE x Erzeugungsmix dieses Landes
                                    in derselben Viertelstunde/Stunde
  * Export aus Deutschland        = physikalischer Fluss aus DE x deutscher Erzeugungsmix
                                    in derselben Viertelstunde

Quelle: Energy-Charts (Fraunhofer ISE), api.energy-charts.info, CC BY 4.0, Daten aus
ENTSO-E. Die API erlaubt keine Abrufe direkt aus dem Browser (CORS), deshalb läuft das
hier täglich als GitHub Action.

Schreibt:
  handel/mix_tage.json  vollständige Tageswerte (Grundlage für spätere Läufe)
  handel/mix.json       was die Seite lädt: Stunden (letzte 8 Tage), Tage (letzte 400), Monate (alle)
  handel/protokoll.txt  Ablauf des letzten Laufs
"""
import json
import os
import sys
import time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "handel")
TZ = ZoneInfo("Europe/Berlin")
API = "https://api.energy-charts.info"
UA = {"User-Agent": "Energie-Dashboard (github.com/hector-panzer/Energy-Germany-Dashbord)"}
START = date(2015, 1, 1)
CATS = ["kern", "wind", "pv", "wasser", "bio", "gas", "stein", "braun", "sonst", "unbek"]
# Energy-Charts-Code, Name in cbpf, Name im Dashboard
COUNTRIES = [
    ("at", "Austria", "Österreich"), ("be", "Belgium", "Belgien"), ("ch", "Switzerland", "Schweiz"),
    ("cz", "Czech Republic", "Tschechien"), ("dk", "Denmark", "Dänemark"), ("fr", "France", "Frankreich"),
    ("lu", "Luxembourg", "Luxemburg"), ("nl", "Netherlands", "Niederlande"), ("no", "Norway", "Norwegen"),
    ("pl", "Poland", "Polen"), ("se", "Sweden", "Schweden"),
]
LOG = []


def log(*a):
    s = " ".join(str(x) for x in a)
    print(s, flush=True)
    LOG.append(s)


def cat_of(name):
    n = name.lower()
    if any(w in n for w in ("consumption", "trading", "load", "share")):
        return None
    if "nuclear" in n: return "kern"
    if "wind" in n: return "wind"
    if "solar" in n: return "pv"
    if "pumped storage" in n or "battery" in n: return "sonst"
    if "hydro" in n or "geothermal" in n or "other renewable" in n: return "wasser"
    if "biomass" in n: return "bio"
    if "lignite" in n or "brown coal" in n: return "braun"
    if "coal" in n: return "stein"
    if "gas" in n: return "gas"
    return "sonst"  # Öl, Abfall, Sonstige


_last = [0.0]
def get(path, params, tries=8):
    """Höflich abrufen: mindestens 6 s Abstand, bei 429 länger warten."""
    wait = 60
    for k in range(tries):
        dt = time.time() - _last[0]
        if dt < 6: time.sleep(6 - dt)
        _last[0] = time.time()
        try:
            r = requests.get(API + path, params=params, headers=UA, timeout=180)
        except requests.RequestException as e:
            log("  Fehler", path, params, e); time.sleep(wait); wait = min(wait * 2, 600); continue
        if r.status_code == 200:
            return r.json()
        if r.status_code == 404:
            return None
        log("  HTTP", r.status_code, path, params.get("country"), params.get("start"), "– warte", wait, "s")
        time.sleep(wait); wait = min(wait * 2, 600)
    raise RuntimeError(f"{path} {params} nicht abrufbar")


def mix_table(js):
    """unix_seconds -> {cat: MW} (nur Erzeugung, negative Werte = 0)."""
    if not js or not js.get("unix_seconds"):
        return {}
    ts = js["unix_seconds"]
    cols = [(cat_of(p["name"]), p["data"]) for p in js.get("production_types", [])]
    cols = [(c, d) for c, d in cols if c]
    out = {}
    for i, t in enumerate(ts):
        m = defaultdict(float); ok = False
        for c, d in cols:
            v = d[i] if i < len(d) else None
            if v is None: continue
            ok = True
            if v > 0: m[c] += v
        if ok and sum(m.values()) > 0:
            out[t] = m
    return out


def shares(tab, t):
    """Mix-Anteile zum Zeitpunkt t (Sekunden), notfalls aus dem Wert der vollen Stunde/Viertelstunde davor."""
    for tt in (t, t - t % 900, t - t % 3600):
        m = tab.get(tt)
        if m:
            s = sum(m.values())
            return {c: v / s for c, v in m.items()}
    return None


def berlin_day(t):
    return datetime.fromtimestamp(t, TZ).date().isoformat()


def load_days():
    p = os.path.join(OUT, "mix_tage.json")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    return {}


def empty_day():
    return {"imp": [0.0] * len(CATS), "exp": [0.0] * len(CATS),
            "cimp": {c[2]: [0.0] * len(CATS) for c in COUNTRIES}, "cexp": {c[2]: 0.0 for c in COUNTRIES}}


def process(a, b, days, hourly):
    """Zeitraum [a, b] (Datum) abrufen und auf Tage (und Stunden) verteilen."""
    p = {"start": a.isoformat(), "end": b.isoformat()}
    cb = get("/cbpf", {"country": "de", **p})
    if not cb or not cb.get("unix_seconds"):
        log("  keine Grenzflüsse für", a, "bis", b); return
    ts = cb["unix_seconds"]
    flows = {c["name"]: c["data"] for c in cb["countries"]}
    de = mix_table(get("/public_power", {"country": "de", **p}))
    nb = {}
    for code, en, de_name in COUNTRIES:
        if en not in flows:
            continue
        nb[de_name] = mix_table(get("/public_power", {"country": code, **p}))
        if not nb[de_name]:
            log("  keine Erzeugungsdaten für", de_name, a, "–", b, "(Import wird als „unbekannt“ gezählt)")
    touched = set()
    for i, t in enumerate(ts):
        step = (ts[i + 1] - t) if i + 1 < len(ts) else (t - ts[i - 1] if i else 900)
        step = min(step, 3600) / 3600.0  # Stunden
        d = berlin_day(t)
        if d < a.isoformat() or d > b.isoformat():
            continue
        if d not in touched:
            days[d] = empty_day(); touched.add(d)
        day = days[d]
        sde = shares(de, t)
        hk = (t - t % 3600) * 1000
        for code, en, name in COUNTRIES:
            v = flows.get(en, [None])[i] if en in flows else None
            if v is None:
                continue
            mwh = v * 1000 * step  # GW -> MWh
            if v > 0:  # Import nach DE
                s = shares(nb.get(name, {}), t) or {"unbek": 1.0}
                for c, f in s.items():
                    k = CATS.index(c)
                    day["imp"][k] += mwh * f; day["cimp"][name][k] += mwh * f
                    if hourly is not None: hourly[hk]["imp"][k] += v * 1000 * f * step
            elif v < 0:  # Export aus DE
                e = -mwh
                day["cexp"][name] += e
                s = sde or {"unbek": 1.0}
                for c, f in s.items():
                    k = CATS.index(c)
                    day["exp"][k] += e * f
                    if hourly is not None: hourly[hk]["exp"][k] += -v * 1000 * f * step
    log("  ", a, "bis", b, ":", len(touched), "Tage")


def r1(x):
    return round(x / 1000, 2)  # MWh -> GWh, 2 Nachkommastellen


def write(days, hourly):
    os.makedirs(OUT, exist_ok=True)
    keys = sorted(days)
    with open(os.path.join(OUT, "mix_tage.json"), "w", encoding="utf-8") as f:
        json.dump(days, f, separators=(",", ":"))
    names = [c[2] for c in COUNTRIES]
    pack = lambda arr: [r1(x) for x in arr]
    # Monate
    mon = {}
    for d in keys:
        m = d[:7]
        if m not in mon: mon[m] = empty_day()
        M, D = mon[m], days[d]
        for k in range(len(CATS)):
            M["imp"][k] += D["imp"][k]; M["exp"][k] += D["exp"][k]
            for n in names: M["cimp"][n][k] += D["cimp"][n][k]
        for n in names: M["cexp"][n] += D["cexp"][n]
    def block(src, ks):
        return {"keys": ks, "imp": [pack(src[k]["imp"]) for k in ks], "exp": [pack(src[k]["exp"]) for k in ks],
                "cimp": {n: [pack(src[k]["cimp"][n]) for k in ks] for n in names},
                "cexp": {n: [r1(src[k]["cexp"][n]) for k in ks] for n in names}}
    hk = sorted(hourly)
    out = {
        "stand": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "quelle": "Energy-Charts (Fraunhofer ISE), Daten: ENTSO-E, CC BY 4.0; eigene Berechnung (Durchschnittsmix)",
        "cats": CATS, "countries": names, "einheit": "GWh je Tag/Monat; Stunden: mittlere Leistung in MW",
        "tage": block(days, keys[-400:]),
        "monate": block(mon, sorted(mon)),
        "stunden": {"t": hk, "imp": [[round(x) for x in hourly[h]["imp"]] for h in hk],
                    "exp": [[round(x) for x in hourly[h]["exp"]] for h in hk]},
    }
    with open(os.path.join(OUT, "mix.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    with open(os.path.join(OUT, "protokoll.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(LOG) + "\n")


def main():
    days = load_days()
    today = datetime.now(TZ).date()
    end = today - timedelta(days=1)
    if days:
        start = max(START, date.fromisoformat(max(days)) - timedelta(days=10))
    else:
        start = START
    if "--voll" in sys.argv:
        start = START
    log("Handelsmix: lade", start, "bis", end)
    # Stunden der letzten 8 Tage (eigener Abruf, damit sie immer vollständig sind)
    h_start = end - timedelta(days=7)
    t_budget = time.time() + 100 * 60  # nach 100 Minuten speichern und beim nächsten Lauf weitermachen
    a = start
    while a < h_start:
        b = min(date(a.year, 12, 31), h_start - timedelta(days=1))
        process(a, b, days, None)
        write(days, {})
        a = b + timedelta(days=1)
        if time.time() > t_budget:
            log("Zeitbudget erreicht – Rest beim nächsten Lauf"); return
    hourly = defaultdict(lambda: {"imp": [0.0] * len(CATS), "exp": [0.0] * len(CATS)})
    process(h_start, end, days, hourly)
    write(days, hourly)
    log("fertig:", len(days), "Tage gespeichert")


if __name__ == "__main__":
    main()
