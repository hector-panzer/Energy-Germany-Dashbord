# Strom in Deutschland – Energie-Dashboard

Ein kleines Dashboard für den deutschen Strommarkt: Erzeugung nach Energieträgern, Netzlast, Residuallast, Day-Ahead-Preise, Import/Export und eine Merit-Order-Schätzung.

- Die Seite lädt die Daten beim Öffnen direkt von [SMARD.de](https://www.smard.de) (Bundesnetzagentur, CC BY 4.0).
- `data.json` ist nur ein Ersatz-Datenstand, falls SMARD nicht erreichbar ist (`update_smard.py` erzeugt ihn neu).
- Läuft als statische Seite auf GitHub Pages.
- Zeiträume von 24 Stunden bis „Seit 2015“: lange Zeiträume lädt die Seite als Tages-, Wochen- oder Monatswerte direkt von SMARD.
- Import/Export nach Energieträger: `scripts/update_handelsmix.py` schätzt täglich per GitHub Action (Workflow „Handelsmix aktualisieren“) aus Energy-Charts-Daten (Fraunhofer ISE, ENTSO-E, CC BY 4.0), aus welchen Energieträgern importierter und exportierter Strom stammt (Durchschnittsmix-Methode), und schreibt `handel/mix.json`.
- Szenario: rechnet auf die echte Netz- und Residuallast der letzten Tage den Ladestrom zusätzlicher E-Autos auf, je nach Anteil elektrischer Pkw-Kilometer und Ladezeit. Die Annahmen stehen im Objekt `EV` in `index.html`.
