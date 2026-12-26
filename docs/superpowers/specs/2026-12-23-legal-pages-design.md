# Legal pages: legal notice, privacy policy, terms of use

## Intent

Publish what German and EU law asks of zwoTrainer: a free, MIT-licensed desktop app with an
information-only website, run by one person in Lower Saxony. The pages of training-mcp.app were the
starting point, but that is a paid, hosted service with accounts, so most of its text doesn't apply.

## Goals

- Three short pages in German (binding) and English that describe what zwoTrainer really does.
- Reachable from every website page and from the app.

## Non-goals

- No customer terms (AGB): nothing is sold, and the MIT License already covers use of the software.
- No cookie banner: the site sets no cookies and has no analytics.
- No French version. French riders get the English pages.
- No change to the MIT License. The terms of use must not add conditions to it.

## Basis

| Page | Why |
|---|---|
| Legal notice | § 18(1) MStV: name and address for any site that isn't exclusively personal. § 5 DDG probably applies too: the Lower Saxony media authority (NLM) lists sites that present the provider's own products. |
| Privacy policy | Art. 13 GDPR: GitHub logs visitors' IP addresses, and people write emails. |
| Terms of use | Not required. Explains the licence, training risk and liability in plain words. |

Sources: [§ 5 DDG](https://www.gesetze-im-internet.de/ddg/__5.html),
[§ 18 MStV](https://www.gesetze-bayern.de/Content/Document/MStV-18),
[NLM guide](https://www.nlm.de/fileadmin/dateien/pdf/leitfaden_impressumspflicht_2024.pdf),
[Art. 13 GDPR](https://gdpr-info.eu/art-13-gdpr/),
[GitHub Pages data collection](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages),
[GitHub privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

Left out of the example on purpose: a person responsible under § 18(2) MStV (no journalistic content),
consumer arbitration, VAT ID, prices, withdrawal, cancellation, accounts and processors.

This is research, not legal advice.

## Approaches

1. **Pages on the website, linked from the app (recommended).** One source, and a correction doesn't
   need an app release.
2. Texts inside the app as well. Works offline, but old versions keep outdated texts, and every
   change needs three languages.
3. Legal notice and privacy policy only. Less to maintain, but loses the training-risk note and the
   third page the owner asked for.

## Where things go

| Page | English | German |
|---|---|---|
| Legal notice | `/legal-notice` | `/de/impressum` |
| Privacy policy | `/privacy` | `/de/datenschutz` |
| Terms of use | `/terms` | `/de/nutzungsbedingungen` |

- **Website.** VitePress hides its footer on every page with a sidebar, so a footer link alone would
  miss most of the docs. Add the links to the footer, to a **Legal** group under **More**, and as a
  small line below each docs page. The label reads "Legal notice (Impressum)".
- **App.** Add the three links to **Settings → App → About**. German opens the German pages, the
  other languages the English ones. New strings in English, German and French.
- German pages are marked `lang="de"`. Each page links to its other language.
- **`docs-site/reference/data.md`** says only what you switch on leaves your computer, but the update
  check is on by default. Correct it so it agrees with the privacy policy.
- Work on a new branch from `develop`, separate from the open MCP branch.

## Checks

- Compare every statement about the app with the code before publishing. So far they come from the
  project's documentation.
- A test that the pages the app links to exist in `docs-site/`.
- The full check list in `AGENTS.md`, plus a look at the pages and the About section in both themes.

## Open points for the owner

1. **Second contact route.** § 5 DDG asks for one besides email. The NLM names phone, fax or contact
   form. The draft uses GitHub Issues, which is weaker because it is public and needs an account.
2. **Mailbox.** `info@zwotrainer.cc` must work before the pages go live.
3. **Buy Me a Coffee.** The draft assumes you see name, message and amount of a donation.

## Draft texts

`{ADDRESS}` is the owner's full name and postal address. It appears only in the published pages.

### Impressum (German)

> **Angaben gemäß § 5 DDG und § 18 Abs. 1 MStV**
>
> {ADDRESS}
>
> **Kontakt**
> E-Mail: info@zwotrainer.cc
> Fragen und Fehler zur App: github.com/steffenr/zwo-trainer/issues (öffentlich)
>
> **Über zwoTrainer**
> zwoTrainer ist ein kostenloses Open-Source-Projekt. Diese Website informiert über die App. Verkauft
> wird hier nichts.
>
> **Kein Medizinprodukt**
> zwoTrainer steuert Smarttrainer und zeichnet Trainings auf. Die App ist kein Medizinprodukt und
> dient nicht dazu, Krankheiten zu erkennen, zu überwachen oder zu behandeln.
>
> **Marken**
> Zwift, Garmin, Strava, Intervals.icu und COROS sind Marken ihrer Inhaber. zwoTrainer ist mit ihnen
> nicht verbunden.

### Legal notice (English)

> The German version is binding.
>
> **Information under § 5 DDG and § 18(1) MStV**
>
> {ADDRESS}, Germany
>
> **Contact**
> Email: info@zwotrainer.cc
> Questions and bugs: github.com/steffenr/zwo-trainer/issues (public)
>
> **About zwoTrainer**
> zwoTrainer is a free open-source project. This website provides information about the app. Nothing
> is sold here.
>
> **Not a medical device**
> zwoTrainer controls smart trainers and records workouts. It is not a medical device and is not
> meant to detect, monitor or treat any illness.
>
> **Trademarks**
> Zwift, Garmin, Strava, Intervals.icu and COROS are trademarks of their owners. zwoTrainer isn't
> affiliated with them.

### Datenschutzerklärung (German)

> Stand: {DATE}
>
> **Kurz gesagt**
> zwoTrainer hat kein Benutzerkonto, keine Werbung, keine Analyse und keinen eigenen Server. Deine
> Trainingsdaten liegen auf deinem Computer. Ich bekomme sie nicht.
>
> **Verantwortlicher**
> {ADDRESS}, E-Mail: info@zwotrainer.cc
>
> **Diese Website**
> Die Website liegt bei GitHub Pages, einem Dienst von GitHub (GitHub, Inc., USA, und GitHub B.V.,
> Niederlande). Beim Aufruf verarbeitet GitHub deine IP-Adresse und speichert sie aus
> Sicherheitsgründen. Eine feste Speicherdauer nennt GitHub nicht. Ich habe keinen Zugriff auf diese
> Protokolle. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO: mein Interesse, die Website sicher und
> zuverlässig bereitzustellen. Dabei können Daten in die USA gelangen. GitHub ist nach dem EU-US Data
> Privacy Framework zertifiziert und nutzt Standardvertragsklauseln. Mehr dazu in der
> Datenschutzerklärung von GitHub.
>
> Die Website setzt keine Cookies und lädt keine Inhalte von anderen Anbietern. Stellst du helle oder
> dunkle Darstellung ein, merkt sich das dein Browser. Das ist für die gewünschte Funktion nötig
> (§ 25 Abs. 2 Nr. 2 TDDDG).
>
> **Die App**
> Profil, Leistungs- und Herzfrequenzdaten, Trainings und Zugangsdaten speichert die App nur auf
> deinem Computer. In diesen Fällen verlassen Daten deinen Computer:
>
> - **Updates:** Die App fragt nach dem Start und alle 6 Stunden bei GitHub nach einer neuen Version.
>   Dabei erhält GitHub deine IP-Adresse, aber keine Trainingsdaten. Rechtsgrundlage ist Art. 6 Abs. 1
>   lit. f DSGVO: mein Interesse, Fehler und Sicherheitslücken schnell zu beheben. Das ist
>   voreingestellt. Du kannst es unter Einstellungen → App → Updates ausschalten.
> - **Garmin Connect:** Nur wenn du dich anmeldest. Du meldest dich direkt bei Garmin an. Die App
>   speichert den Sitzungsschlüssel, nicht dein Passwort, und überträgt deine Fahrten je nach
>   Einstellung. Bei der Anmeldung lädt sie einmal öffentliche Zugangsdaten des Projekts garth.
> - **Intervals.icu:** Nur wenn du einen API-Schlüssel einträgst. Die App überträgt dann deine Fahrten
>   je nach Einstellung.
> - **Profil-Sync:** Nur wenn du einen Ordner auswählst. Die App legt Profile und Fahrten dort ab. Dein
>   Cloud-Anbieter überträgt sie.
> - **KI-Assistenten:** Nur wenn du den Zugriff erlaubst. Der Assistent kann dann Profil, Pläne und
>   Fahrten lesen. Läuft er in der Cloud, gehen diese Daten an seinen Anbieter.
>
> Bei diesen freiwilligen Verbindungen überträgst du deine Daten selbst an den jeweiligen Anbieter.
> Dazu können Gesundheitsdaten wie die Herzfrequenz gehören. Es gilt dessen Datenschutzerklärung. Ich
> erhalte diese Daten nicht.
>
> **Kontakt**
> Schreibst du mir eine E-Mail, verarbeite ich deine Adresse und deine Nachricht, um zu antworten
> (Art. 6 Abs. 1 lit. f DSGVO). Ich lösche sie, sobald sie nicht mehr gebraucht wird und keine
> gesetzliche Pflicht zur Aufbewahrung besteht. Beiträge auf GitHub sind öffentlich. Bitte
> veröffentliche dort keine Gesundheits- oder Zugangsdaten.
>
> **Buy Me a Coffee**
> Der Link führt zu einem externen Anbieter. Erst wenn du ihn anklickst, erhält dieser Daten von dir.
> Unterstützt du das Projekt, sehe ich deinen angegebenen Namen, deine Nachricht und den Betrag. Ich
> verarbeite sie, um die Zahlung zuzuordnen (Art. 6 Abs. 1 lit. f DSGVO) und gesetzliche Pflichten zu
> erfüllen (Art. 6 Abs. 1 lit. c DSGVO).
>
> **Deine Rechte**
> Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung und
> Datenübertragbarkeit.
>
> **Du kannst einer Verarbeitung auf Grundlage von Art. 6 Abs. 1 lit. f DSGVO aus Gründen, die sich aus
> deiner besonderen Situation ergeben, jederzeit widersprechen.** Eine E-Mail genügt.
>
> Du kannst dich bei einer Datenschutzbehörde beschweren, zum Beispiel beim Landesbeauftragten für den
> Datenschutz Niedersachsen, Prinzenstraße 5, 30159 Hannover, poststelle@lfd.niedersachsen.de.
>
> Du musst mir keine Daten geben. Automatisierte Entscheidungen oder Profiling finden nicht statt.

### Privacy policy (English)

> Last updated: {DATE}. The German version is binding.
>
> **In short**
> zwoTrainer has no account, no ads, no analytics and no server of its own. Your training data stays on
> your computer. I don't receive it.
>
> **Controller**
> {ADDRESS}, Germany, email: info@zwotrainer.cc
>
> **This website**
> The website is hosted on GitHub Pages, a service of GitHub (GitHub, Inc., USA, and GitHub B.V.,
> Netherlands). When you open a page, GitHub processes your IP address and stores it for security
> purposes. GitHub doesn't state a fixed retention period. I have no access to these logs. The legal
> basis is Art. 6(1)(f) GDPR: my interest in providing the website securely and reliably. Data may be
> transferred to the USA. GitHub is certified under the EU-US Data Privacy Framework and uses standard
> contractual clauses. See GitHub's privacy statement for more.
>
> The website sets no cookies and loads nothing from other providers. If you choose light or dark mode,
> your browser remembers it. This is necessary for the function you asked for (§ 25(2) no. 2 TDDDG).
>
> **The app**
> The app stores your profile, power and heart-rate data, workouts and sign-ins only on your computer.
> Data leaves your computer in these cases:
>
> - **Updates:** The app asks GitHub for a new version after launch and every 6 hours. GitHub receives
>   your IP address but no training data. The legal basis is Art. 6(1)(f) GDPR: my interest in fixing
>   bugs and security problems quickly. This is on by default. You can switch it off under
>   Settings → App → Updates.
> - **Garmin Connect:** Only if you sign in. You sign in directly with Garmin. The app stores the
>   session token, not your password, and uploads your rides depending on your settings. At sign-in it
>   downloads public client credentials from the garth project once.
> - **Intervals.icu:** Only if you enter an API key. The app then uploads your rides depending on your
>   settings.
> - **Profile sync:** Only if you choose a folder. The app stores profiles and rides there, and your
>   cloud provider transfers them.
> - **AI assistants:** Only if you allow access. The assistant can then read your profile, plans and
>   rides. If it runs in the cloud, this data goes to its provider.
>
> With these optional connections, you send your data to the provider yourself. It can include health
> data such as heart rate. The provider's privacy policy applies. I don't receive this data.
>
> **Contact**
> If you email me, I process your address and message to reply (Art. 6(1)(f) GDPR). I delete them once
> they are no longer needed, unless the law requires me to keep them. Posts on GitHub are public.
> Please don't post health data or credentials there.
>
> **Buy Me a Coffee**
> The link leads to an external provider, which receives data from you only once you click it. If you
> support the project, I see the name you entered, your message and the amount. I process them to match
> the payment (Art. 6(1)(f) GDPR) and to meet legal obligations (Art. 6(1)(c) GDPR).
>
> **Your rights**
> You have the right to access, rectification, erasure, restriction of processing and data portability.
>
> **You can object at any time, on grounds relating to your particular situation, to processing based on
> Art. 6(1)(f) GDPR.** An email is enough.
>
> You can complain to a data protection authority, for example Der Landesbeauftragte für den
> Datenschutz Niedersachsen, Prinzenstraße 5, 30159 Hannover, Germany, poststelle@lfd.niedersachsen.de.
>
> You don't have to give me any data. There is no automated decision-making or profiling.

### Nutzungsbedingungen (German)

> **Lizenz**
> zwoTrainer ist kostenlos und steht unter der MIT-Lizenz. Sie regelt, wie du die Software nutzen,
> ändern und weitergeben darfst. Diese Seite erklärt, was beim Training wichtig ist, und schränkt die
> Lizenz nicht ein.
>
> **Training und Gesundheit**
> Die App steuert den Widerstand deines Trainers. Trainiere nur, wenn du gesund bist, und brich bei
> Schmerzen, Schwindel oder Unwohlsein sofort ab. Frag vor intensivem Training oder bei
> Vorerkrankungen eine Ärztin oder einen Arzt. Trainingspläne, FTP-Werte und Zonen sind Berechnungen
> und keine medizinische Beratung. Das gilt auch für Pläne von KI-Assistenten.
>
> **Verfügbarkeit**
> Es gibt keinen Anspruch auf Updates, Support oder bestimmte Funktionen. Verbindungen zu anderen
> Diensten wie Garmin können ausfallen, wenn diese etwas ändern. Sichere wichtige Daten selbst.
>
> **Haftung**
> Die Software wird ohne Gewährleistung bereitgestellt, soweit das Gesetz es erlaubt. Unberührt bleibt
> die gesetzliche Haftung für Vorsatz und grobe Fahrlässigkeit, für Schäden an Leben, Körper oder
> Gesundheit, für arglistig verschwiegene Mängel und nach dem Produkthaftungsgesetz.
>
> **Recht**
> Es gilt deutsches Recht. Zwingende Verbraucherrechte deines Wohnsitzlandes bleiben erhalten.

### Terms of use (English)

> The German version is binding.
>
> **Licence**
> zwoTrainer is free and available under the MIT License, which sets out how you may use, change and
> share the software. This page explains what matters when you train and doesn't restrict the licence.
>
> **Training and health**
> The app controls the resistance of your trainer. Only train when you are healthy, and stop at once if
> you feel pain, dizziness or unwell. Ask a doctor before intense training or if you have a medical
> condition. Training plans, FTP values and zones are calculations, not medical advice. This also
> applies to plans made by AI assistants.
>
> **Availability**
> There is no entitlement to updates, support or particular features. Connections to other services
> such as Garmin can fail when those services change. Back up important data yourself.
>
> **Liability**
> The software is provided without warranty, as far as the law allows. Statutory liability remains
> unaffected for intent and gross negligence, for injury to life, body or health, for defects concealed
> in bad faith, and under the German Product Liability Act.
>
> **Law**
> German law applies. Mandatory consumer rights of your country of residence remain in place.
