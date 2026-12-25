# Anubis Desktop

Windows-Desktop-Client für den Anubis-Sprachassistenten.

## Was das ist

Das Programm öffnet die bestehende Anubis-Web-UI in einem eigenen Desktop-Fenster. Es ist kein separater Server und kein lokales Modell: Server, Validierung und Sprachverarbeitung laufen zentral auf dem VPS. Der lokale Helper (`127.0.0.1:8765`) wird für die lokalen Funktionen benötigt.

## Voraussetzungen

- Windows 10/11 (x64)
- Internetverbindung für die Web-UI
- Anubis Helper 1.0.3 lokal installiert und startbar
- Der Helper bindet an `127.0.0.1:8765`

## Bedienung

- Beim Start öffnet sich das Chat-Fenster.
- Beim Schließen des Fensters wird es in den Tray versteckt.
- Über das Tray-Symbol: **Anubis öffnen**, **Web-Suche**, **Helper starten**, **Autostart**, **Beenden**.
- Der Tray zeigt den Helper-Status und die Helper-Version.
- **Autostart** startet Anubis beim Windows-Login.

## Web-Suche

**Web-Suche** öffnet ein eigenes kleines Fenster. Dort kannst du eine Anfrage eingeben; der Desktop-Client ruft den lokalen Helper auf und zeigt die Treffer mit Titel, Link und Zusammenfassung. Der Helper muss laufen; wenn er nicht erreichbar ist, zeigt das Fenster eine entsprechende Fehlermeldung.

Die Web-Suche ist eine separate Suche. Für eine vollständige Antwort im Chat kannst du die Treffer anschließend in den Chat geben; der Chat validiert Quellen serverseitig.

## Dateien

- `main.js` – Electron-Hauptprozess
- `preload.js` – sichere IPC-Schnittstelle für die Web-Suche
- `search.html` – Web-Suche-Fenster
- `icon.png` / `icon.ico` – App-/Tray-Icon
- `README.md` – diese Datei

## Build

```bat
npm install
npm run build
```

Ergebnis liegt in `dist\`.

## Hinweis

Der Installer ist nicht code-signiert. Windows/SmartScreen kann daher vorher fragen. Nur installieren, wenn die Datei von der vertrauten Quelle stammt und die Prüfsumme passt.