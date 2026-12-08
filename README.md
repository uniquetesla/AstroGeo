# AstroGeo

Multiplayer-Geografie-Spiel für GTA-RP-Communities. Die mitgelieferten Bilder zeigen ein fiktives Demo-Gebiet. Eine freigegebene GTA-5-Karte und eigene RP-Screenshots lassen sich über die App importieren.

## Lokal starten

Node.js 24 oder neuer genügt. Die App verwendet das integrierte SQLite-Modul und hat keine zusätzlichen Paketabhängigkeiten.

```sh
npm start
```

Der Dienst lauscht standardmäßig auf Port 3000. `PORT` und `HOST` lassen sich per Umgebungsvariable setzen.

## Karte und Orte verwalten

1. Setze `ADMIN_PASSWORD` sicher in der Serverumgebung. Es muss mindestens 16 Zeichen lang sein.
2. Öffne `/setup` und melde dich mit diesem Passwort an.
3. Lade deine freigegebene Karte als PNG, JPG oder WebP hoch.
4. Klicke den Standort auf der Karte an, gib ihm einen Namen und lade das passende Foto hoch. Pro Bild sind bis zu 10 MB möglich.

Ein Kartentausch setzt eine leere Standortliste voraus. So werden gespeicherte Koordinaten nie auf eine andere Karte übertragen. Die Admin-Sitzung läuft nach acht Stunden ab. Nach fünf Fehlversuchen greift eine IP-basierte 15-Minuten-Sperre. Hinter einem Reverse Proxy zählt die Adresse des Proxys.

## Spielen

Der Host erstellt eine Lobby und teilt den vierstelligen Code. 1v1 startet mit zwei Personen, 2v2 mit vier Personen in zwei automatisch zugeteilten Teams und Free-for-all mit 1–20 Personen.

Starte über **Lobby erstellen** und wähle anschließend deinen Spielmodus. Während der Runde liegt die Karte unten rechts über dem Standortfoto. Du kannst sie vergrößern, mit Mausrad oder Zwei-Finger-Geste zoomen und per Ziehen verschieben. Ein Klick oder Tipp auf die Karte setzt den Pin. Der Lautsprecher in der Navigation schaltet die Spieltöne ein oder aus.

Der Host kann über die Spielerliste andere Spieler entfernen, auch während einer laufenden Partie. Entfernte Spieler werden zur Startseite zurückgeleitet. Solange die Lobby noch auf den Spielstart wartet, können sie mit dem Raumcode erneut beitreten.

Eine Partie enthält bis zu fünf zufällig ausgewählte, unterschiedliche Orte aus der Standortliste. Ohne eigene Orte gibt es eine Demo-Runde. Pro Runde stehen 60 Sekunden zur Verfügung. Ein exakter Tipp ergibt 5.000 Punkte. In 2v2 werden die Punkte pro Team addiert. Gleichstände auf dem ersten Platz werden als Siege für alle Erstplatzierten gewertet.

## Betrieb auf eigener Domain

Betreibe eine Node-Instanz hinter einem HTTPS-Reverse-Proxy und setze `COOKIE_SECURE=1`. Der Adminbereich ist dann unter `https://<domain>.de/setup` erreichbar. Der öffentliche Spielbereich, die Statistik und der Adminbereich laufen über denselben Dienst.

Die SQLite-Datei speichert Uploads, Standorte und abgeschlossene Partien unter `data/astrogeo.sqlite`. Verwende für `DATA_DIR` einen absoluten Pfad auf einem persistenten Volume und sichere die Datenbank regelmäßig. Aktive Lobbys und Admin-Sitzungen liegen im Arbeitsspeicher und enden bei einem Serverneustart.
