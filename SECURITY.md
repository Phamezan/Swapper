# Security

## Reporting a vulnerability

Report security problems privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** to file a private security advisory on [github.com/Phamezan/Swapper](https://github.com/Phamezan/Swapper). Do not open public issues for security problems, and do not include Riot account identifiers, session files or access tokens in a report.

## Privacy and storage

Swapper stores account names, Riot account identifiers, settings, and references to encrypted session snapshots in `%LOCALAPPDATA%\Swapper`. Session snapshots are encrypted with Windows DPAPI for the current Windows user and are not sent to the phone or a Swapper server. Riot's own live client files remain under `%LOCALAPPDATA%\Riot Games`. Copying a vault to a different Windows account generally will not make it usable there.

When a TFT game ends, Swapper keeps a copy of the client's end-of-game file in `%LOCALAPPDATA%\Swapper\tft-history`, also with the TFT overlay turned off. It holds the whole lobby's Riot IDs, boards and places. These files stay on your PC, are not removed automatically and remain after an uninstall. To remove your saved TFT games, exit Swapper and delete the `tft-history` folder; your saved sign-ins are stored separately and are not affected.

The TFT overlay reads the game's window and its local log file. It does not read the game's memory. Screen images are used to read the shop, gold, level and similar values and are not sent anywhere.

Swapper reads the local Riot and League clients to identify a signed-in account and provide remote controls. It does not request passwords or use a Riot developer API key. For public statistics, game data and updates it contacts op.gg, lolalytics, u.gg, Riot's Data Dragon and TFT patch notes, CommunityDragon, GitHub and the TFT sites listed in [credits](docs/credits.md#teamfight-tactics). It sends a player's Riot ID and region in two cases only:

- **League profiles**: to u.gg, when your League Client didn't return the season record of a profile you open.
- **TFT**: to LoLCHESS, and to MetaTFT when LoLCHESS doesn't answer, for your own account on the TFT dashboard and for a player you open from a match lobby. Their profile is kept on your PC for about a week.

Riot may change its clients independently, so a future client update can require a Swapper update.
