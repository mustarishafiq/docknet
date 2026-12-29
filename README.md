# DockNet

[Bahasa Melayu](README.ms.md)

Reads the weight from a weighbridge indicator, waits until it is stable, then saves the weigh in and weigh out.

![Demo: a lorry is weighed in with its load, then out empty, and the ticket shows the net weight](docs/images/demo.gif)

- The screen turns green only when the weight is stable and ready to save
- Lorries, tankers and trailers, with the weight of each container and the goods inside
- A yard list of containers and chassis that were left behind, to be picked up by any lorry
- Weekly driver weights, taken off the lorry weight
- A list of lorries with their usual empty weight, and a warning when one is far off
- Company and product lists that find spelling duplicates and merge them
- Ticket corrections that never touch the weights, and a record of who did what
- Tickets, printed slips, CSV and a daily summary, in English and Malay
- Works without internet, on the PC next to the weighbridge

| Containers | Yard |
|---|---|
| ![Weighing a container lorry, with the net weight of the goods](docs/images/trailer.webp) | ![Containers and a chassis in the yard, each with its weight](docs/images/yard.webp) |
| **Drivers** | **Summary** |
| ![Drivers with their latest weight and who is due](docs/images/drivers.webp) | ![Tonnes received and dispatched each day](docs/images/summary.webp) |
| **Lists** | **Activity** |
| ![Lorries with their usual empty weight, one of them unusual](docs/images/lists.webp) | ![Who weighed and corrected each ticket](docs/images/activity.webp) |

<details>
<summary>On a phone</summary>

| Demo | Weigh | Yard | Malay |
|---|---|---|---|
| ![Demo on a phone](docs/images/demo-phone.gif) | ![Weighing on a phone](docs/images/weigh-phone.webp) | ![Yard on a phone](docs/images/yard-phone.webp) | ![Weighing page in Malay](docs/images/malay-phone.webp) |

</details>

The names and figures in these pictures are sample data.

## Start

1. Install Node.js 22.13 or newer on the PC connected to the indicator.
2. Windows: double-click `start.bat`. Other systems: `npm install`, then `npm start`.
3. Open http://localhost:8080 and create the admin account.

The system starts with a simulator. To use it from other PCs or phones on the same network, set `HOST=0.0.0.0` before starting. Traffic is not encrypted (HTTP), so use it on an internal network only.

### Upgrade

1. Close the old system and keep a copy of its `data` folder.
2. Extract the new version into a new folder, then copy the old `data` folder into it.
3. Open `start.bat` in the new folder. The database is updated automatically. The first install in a new folder needs internet.

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Server address |
| `PORT` | `8080` | Web port |
| `DATA_DIR` | `./data` | Database and backup location |

## Language and system name

- English is the default. Switch to **Melayu** on the login page, in the side menu, or under **More** on a phone. The choice is saved in that browser only.
- Slips and CSV files follow the selected language.
- Change the system name and the company name in **Settings > General**. Slips use the company name.
- Translations are in `public/lang.js`.

## Connect the real indicator

1. Plug in the serial/USB cable and set the indicator output to *continuous*. Close any other program that uses the same COM port.
2. Open **Settings > Indicator**, choose **Real indicator** and the port, then press **Detect settings automatically**.
3. Compare the detected weight with the indicator display, then press **Yes, use these settings**.

If nothing is found, open **Manual serial settings** and enter the values from the indicator manual. **Raw data** shows what is being received.

Before real use, compare the system with the indicator display at several weights, including empty and fully loaded.

## Lorries, trailers, containers and tankers

- **Lorry and tanker:** two weighings, in and out. The goods weight is the difference.
- **Trailer:** weigh each time the load changes, and select what is on the lorry at that moment. The prime mover, chassis and each container are separate units. A container or chassis left behind appears in **Yard** and any lorry can pick it up, including the same one.
- Goods weight = loaded weight - empty weight of the same unit. The prime mover is weighed on every visit, so differences between lorries don't affect the result.
- If a chassis and container are left and picked up together, the goods weight can still be worked out even if they were never weighed separately.
- To get the weight of each of two containers, drop off or pick up one at a time and weigh after each. If there are not enough weighings, the system says what is still unknown and does not guess.

## Drivers

- Register drivers and weigh them every week on the **Drivers** page. A driver last weighed seven days ago is marked **Due**. Operators can record weights; only an admin can rename or deactivate.
- Select the driver at each weighing. Their weight is deducted from the lorry weight. Tick **Driver got out for this weighing** if no driver is on board.
- A ticket keeps the driver's weight at that time. Weekly updates don't change old tickets or lorries still on site.
- The same driver in and out doesn't change the goods weight. If the driver changes or gets out, the difference is accounted for.
- If one driver's weight is missing, no driver weight is deducted, and the system warns when that affects the result.

## Lists

- **Lorries**, **companies** and **products** fill themselves as lorries are weighed. After an upgrade they start with everything in the old tickets.
- The usual empty weight is the middle value of the last five visits, once there are two. An admin can register a fixed one instead. For a trailer it is the prime mover alone.
- If the empty weight is more than 300 kg off, the system asks before saving. Change the limit in **Settings > General**.
- Names follow the spelling in the list, so capital letters and extra spaces no longer create a second company. A name that looks like an existing one is pointed out while typing.
- **Possible duplicates** shows names that look the same. Merging changes every old ticket and report to one name and can't be undone.
- Operators can view the lists. Only an admin can change them.

## Corrections and activity

- **Correct details** on a ticket changes the plate, purpose, company, product, DO number and notes. Weights, times and driver can't be changed: void the ticket and weigh again.
- An operator can correct a ticket while the lorry is on site. A completed ticket needs an admin and a reason.
- The ticket is marked **Corrected** and keeps the old values. The slip shows who corrected it and when.
- **Settings > Activity** (admin) lists every weighing, correction, void, list change, settings change and login, with filters by date, type and person.

## How a weight is confirmed

- Broken or incomplete frames are rejected. The checksum is checked for formats that have one.
- A median of three readings removes a single jump caused by interference.
- The weight must stay within the tolerance for the whole stable time.
- The server takes the weight itself. The browser cannot send a weight, except a manual entry by an admin, which is marked on the ticket.
- After saving, the vehicle must leave before the next weight can be recorded.

## Data

Database: `data/weighbridge.db`. Daily backup: `data/backup/` (last 30). Copy the backup folder somewhere else too, because a disk failure would affect both.

Test: `npm test`

## License

[MIT](LICENSE). The Onest font keeps its own license, the [SIL Open Font License 1.1](public/onest-LICENSE.txt).
