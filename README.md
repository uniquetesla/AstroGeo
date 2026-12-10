# AstroGeo

Multiplayer-Geografie-Spiel mit eigener Spielkarte und eigenen Standortfotos. Karte und Fotos lassen sich im Adminbereich importieren.

## Lokal starten

Node.js 24 oder neuer genügt. Die App verwendet das integrierte SQLite-Modul und hat keine zusätzlichen Paketabhängigkeiten.

```sh
npm start
```

Der Dienst lauscht standardmäßig auf `127.0.0.1:3000`. `PORT` und `HOST` lassen sich per Umgebungsvariable setzen.

## Karte und Orte verwalten

1. Setze `ADMIN_PASSWORD` sicher in der Serverumgebung. Es muss mindestens 16 Zeichen lang sein.
2. Öffne `/setup` und melde dich mit diesem Passwort an.
3. Lade deine freigegebene Karte als PNG, JPG oder WebP hoch.
4. Zoome mit Mausrad oder Zwei-Finger-Geste, verschiebe die Karte durch Ziehen und setze den Standort per Klick oder Tipp. Der Kreis zeigt den Bereich für 5.000 Punkte. Gib dem Ort einen Namen und lade das passende Foto hoch. Über **Bearbeiten** kannst du später Namen, Position und optional das Foto ändern. Pro Bild sind bis zu 10 MB möglich.

Beim Kartenimport erzeugt der Browser eine kleine Vorschau und Kartenkacheln in mehreren Auflösungen bis 8192 Pixel. Während des Spiels und im Adminbereich lädt die Karte beim Zoomen und Verschieben nur die sichtbaren Kacheln der passenden Detailstufe. Für eine vorhandene Karte öffne einmal `/setup` und wähle **Kartenkacheln erstellen**. Original und Standortkoordinaten bleiben erhalten.

Ein Kartentausch setzt eine leere Standortliste voraus. So werden gespeicherte Koordinaten nie auf eine andere Karte übertragen. Die Admin-Sitzung endet nach 30 Minuten Inaktivität oder spätestens nach acht Stunden. Der Login erlaubt fünf Versuche pro 15 Minuten und Anschluss-IP. Hinter einem Reverse Proxy zählt dessen IP für die Begrenzung der App.

## Spielen

Der Host erstellt eine Lobby und teilt den vierstelligen Code. 1v1 startet mit zwei Personen, 2v2 mit vier Personen in zwei automatisch zugeteilten Teams und Free-for-all mit 1–20 Personen.

Starte über **Lobby erstellen** und wähle anschließend deinen Spielmodus. Während der Runde liegt die Karte unten rechts über dem Standortfoto. Du kannst sie vergrößern, mit Mausrad oder Zwei-Finger-Geste zoomen und per Ziehen verschieben. Ein Klick oder Tipp auf die Karte setzt den Pin. Der Lautsprecher in der Navigation schaltet die Spieltöne ein oder aus.

Der Host kann über die Spielerliste andere Spieler entfernen, auch während einer laufenden Partie. Entfernte Spieler werden zur Startseite zurückgeleitet. Solange die Lobby noch auf den Spielstart wartet, können sie mit dem Raumcode erneut beitreten.

Vor dem Start kann der Host unter **Lobby-Einstellungen** den Modus, die Rundenzahl und die Zeit pro Runde ändern. Standard sind bis zu fünf Runden mit je 60 Sekunden. Zwischen 30 und 120 Sekunden sowie bis zu 20 Runden sind wählbar. Jede Runde verwendet einen anderen verfügbaren Standort. Bilder, die länger nicht ausgewählt wurden, kommen zuerst. Identische Bilddateien zählen für die Auswahl als ein Motiv. Bei wenigen Motiven kann dasselbe Foto für mehrere unterschiedliche Standorte vorkommen. Foto und Karte laden vor jeder Runde bis zu zwölf Sekunden vor. Danach startet für alle derselbe bildschirmfüllende Drei-Sekunden-Countdown. Nach dem letzten Tipp oder Ablauf der Zeit erscheint die Auswertung bildschirmfüllend. Zum Starten sind eine importierte Karte und mindestens ein Standort erforderlich. Ein Tipp innerhalb des im Setup markierten Radius von 1 % der Kartenabmessungen ergibt 5.000 Punkte. In 2v2 werden die Punkte pro Team addiert. Gleichstände auf dem ersten Platz werden als Siege für alle Erstplatzierten gewertet.

## Betrieb auf eigener Domain

Betreibe die Node-Instanz hinter einem HTTPS-Reverse-Proxy. Setze `NODE_ENV=production` und optional `PUBLIC_ORIGIN=https://deine-domain.de`. Ohne gültige `PUBLIC_ORIGIN` prüft die App Browseranfragen gegen den am Backend ankommenden `Host`-Header mit dem HTTPS-Schema. Leite dafür den öffentlichen `Host` am Proxy unverändert weiter und konfiguriere dort den erlaubten Domainnamen. Veröffentliche nur den Reverse Proxy und leite Anfragen an den lokalen Node-Port weiter. Setze das Admin-Passwort über die Secret-Verwaltung des Hosts. Für eine zusätzliche Netzwerksperre kannst du `/setup`, `/api/admin/` und `/media/` am Proxy auf dein VPN oder deine Admin-IP beschränken.

Wenn der Reverse Proxy außerhalb des AstroGeo-Containers läuft, setze im AstroGeo-Compose-Dienst `HOST: "0.0.0.0"`. Bei einem Reverse Proxy auf dem Pi-Host veröffentliche den Container-Port nur auf Loopback, zum Beispiel `127.0.0.1:3000:3000`. Bei einem Proxy im gleichen Docker-Netz genügt der interne Container-Port. Nach einer Änderung der Compose-Umgebung den Container mit `docker compose up -d` neu erstellen.

Die importierte Startseitenkarte ist öffentlich sichtbar. Rundenbilder erhalten nur Mitglieder der jeweiligen Partie. Lösungskoordinaten werden ihnen erst nach der Tipp-Phase übermittelt. Die Bestenliste ist öffentlich und zeigt Spielernamen, Spielmodi und Punkte. Standortverwaltung und das Zurücksetzen der Statistiken bleiben angemeldeten Admins vorbehalten. Unter `/setup` löscht **Statistiken zurücksetzen** nach Bestätigung die gespeicherten Ergebnisse. Laufende Partien können danach neue Ergebnisse speichern.

Die SQLite-Datei unter `data/astrogeo.sqlite` speichert Uploads, Standorte und abgeschlossene Partien. Bestehende Uploads bleiben beim Update in der Datenbank. Wenn du bereits eine Karte importiert hast, verwende beim Deployment dasselbe Datenvolume. `DATA_DIR` muss dem Dienstbenutzer gehören und Modus `0700` haben. SQLite-Dateien sind mit Modus `0600` geschützt. Schütze Sicherungen und das Volume ebenfalls auf Host-Ebene. SQLite selbst speichert unverschlüsselt. Aktive Lobbys und Admin-Sitzungen enden bei einem Serverneustart.

### FiveM-Tablet

Standardmäßig ist die Einbettung per iframe gesperrt. Setze im AstroGeo-Dienst deiner Docker-Compose-Konfiguration die exakten Origins des Tablets, zum Beispiel:

```yaml
environment:
  FRAME_ANCESTORS: "https://nui-game-internal https://cfx-nui-mein-tablet"
```

Ersetze `https://cfx-nui-mein-tablet` durch die tatsächliche Origin der Tablet-Ressource. Trenne mehrere Origins mit Leerzeichen oder Kommas. Verwende Origins mit Schema ohne Pfad, abschließenden Schrägstrich oder Wildcards in der Origin-Liste. Eine ungültige Liste lässt die Einbettung gesperrt. Sind mehrere Frames verschachtelt, muss jede übergeordnete Origin freigegeben sein.

Mit dem einzelnen Wert `FRAME_ANCESTORS: "*"` darf jede Origin den Spielbereich und die Statistiken einbetten. Auf `/` und `/statistiken` entfallen dann `frame-ancestors` und `X-Frame-Options`. `/setup` und sämtliche übrigen Routen behalten ihre restriktiven Frame-Header. Der Stern muss allein stehen.

Die Freigabe gilt für den öffentlichen Spielbereich und die Statistiken. `/setup` bleibt in Frames gesperrt und wird im eingebetteten Spiel nicht verlinkt. Das Tablet muss Skripte zulassen. Einen isolierten iframe ohne `allow-same-origin` unterstützt die nachfolgende AstroGeo-Einstellung.

Übernimm die Änderung mit `docker compose up -d`. Verwende im Tablet als iframe-Adresse beispielsweise `https://astrogeo.jl-bingo.win/`. Wenn Cloudflare eine eigene CSP oder `X-Frame-Options` ergänzt, prüfe die effektiven Antwortheader der öffentlichen Routen. Auch zusätzliche CSP-Header können die Einbettung blockieren.

Wenn das Tablet den Browserspeicher im iframe sperrt, bleiben Spielersitzung und Einstellungen im geöffneten Dokument verfügbar. Nach einem vollständigen Seitenwechsel kann ein erneuter Lobby-Beitritt nötig sein.


### Isolierter FiveM-iframe mit `Origin: null`

`ALLOW_NULL_GAME_ORIGIN` ist standardmäßig deaktiviert. Mit `"1"` akzeptiert AstroGeo auch opake Origins für die vorgesehenen JSON-Spielaktionen. Die zugehörigen öffentlichen Ressourcen und geschützten Spielbilder erhalten bei Bedarf gezielte CORS-Header ohne Cookie-Freigabe. Origin `null` weist kein bestimmtes Tablet nach. Lobby- und Host-Aktionen sowie geschützte Bilder prüfen weiterhin Spielersitzungen. Adminrouten, Adminmedien und fremde Origins bleiben von der Ausnahme ausgeschlossen.

1. Merge den PR. Öffne auf dem Pi das Verzeichnis mit der bestehenden Compose-Datei und ermittle bei Bedarf mit `docker compose config --services` den AstroGeo-Dienst.
2. Ergänze oder aktualisiere im bestehenden AstroGeo-Dienst die folgenden Werte. Behalte das bestehende Datenvolume und deine übrigen Einstellungen wie das Admin-Passwort bei.

   ```yaml
   environment:
     NODE_ENV: production
     PORT: "3000"
     HOST: "0.0.0.0"
     DATA_DIR: /data
     COOKIE_SECURE: "1"
     PUBLIC_ORIGIN: "https://astrogeo.jl-bingo.win"
     FRAME_ANCESTORS: "*"
     ALLOW_NULL_GAME_ORIGIN: "1"
   ```

3. Führe `update-astrogeo` aus. Übernimm danach die geänderte Container-Umgebung mit `docker compose up -d --force-recreate astrogeo`. Ersetze `astrogeo`, falls dein Compose-Dienst anders heißt.
4. Prüfe den Preflight über den bestehenden Cloudflare-Tunnel. Die Antwort sollte Status 204 und `Access-Control-Allow-Origin: null` enthalten.

   ```sh
   curl -i -X OPTIONS https://astrogeo.jl-bingo.win/api/room/create \
     -H 'Origin: null' \
     -H 'Access-Control-Request-Method: POST' \
     -H 'Access-Control-Request-Headers: content-type'
   ```

5. Öffne AstroGeo über die vorhandene App im Tablet und erstelle eine Lobby. Weitere Updates kannst du wie bisher mit `update-astrogeo` installieren. Die neue Variable bleibt in Compose gespeichert.
