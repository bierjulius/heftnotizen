# Heftnotizen

Notiz-App für den Mathematikunterricht, die im Browser läuft (iPad mit Apple Pencil, Windows-PC).

- Karierte Heftseiten im echten Maßstab (A4, 5-mm-Karo, Randlinie), außerdem liniert, Millimeterpapier und blanko
- Stundenhefte nach Schuljahr → Klasse → Stunde, Tabs für geöffnete Stunden
- Stift, Textmarker, Radierer (ganzer Strich/präzise), Lasso, Laserpointer, Formerkennung
- Geodreieck, Zirkel, Koordinatensystem, Funktionsgraph aus Term, Timer/Stoppuhr, Bilder
- PDF importieren und beschreiben, Stunde als PDF exportieren (Querformat-Seiten bleiben quer, 297 mm breit)
- Stunde als GoodNotes-Datei (.goodnotes) exportieren: Striche und Bilder bleiben in GoodNotes einzeln bearbeitbar, Karo und PDF-Hintergründe kommen als Hintergrund mit
- GoodNotes-Notizbuch (.goodnotes) importieren: Striche, Farben, Textmarker, Formen, Bilder und PDF-Hintergründe; jede Seite bleibt einzeln bearbeitbar, aufgeteilt in Stunden nach dem Tag, an dem die Seiten angelegt wurden
- HTML-Applets (eigene Datei oder Adresse, z. B. GeoGebra) mit Bedienen/Schreiben-Umschalter

Mitgelieferte Bibliotheken in `lib/`: pdf.js (Apache 2.0) und jsPDF (MIT). `lib/gn-import.js` liest und `lib/gn-export.js` schreibt das GoodNotes-Format (Aufbau nach goodnotes-codec, MIT); es ist nicht offiziell dokumentiert und kann sich mit GoodNotes-Updates ändern (getestet mit GoodNotes 6, Schema 24).
- Notizen bleiben im Browser des jeweiligen Geräts; Austausch über „Sicherung speichern/laden“

Die App besteht aus statischen Dateien und wird über GitHub Pages ausgeliefert.
Auf dem iPad: In Safari öffnen → Teilen → „Zum Home-Bildschirm“, dann läuft sie wie eine App und auch offline.
