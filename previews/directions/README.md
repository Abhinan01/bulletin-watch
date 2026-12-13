# Bulletin Watch design previews

Open [the standalone gallery](../design-preview.html) in a browser. Switch between **Journal**, **Index**, and **Harbor**. **Phone** shows a 375-pixel viewport. The sun or moon in each masthead switches the theme. Choose **Before lookup** to start with the terms box empty. **Example result** simulates a completed lookup for EB-2, Nepal and adjustment of status.

![Three desktop layouts with the same saved example](images/comparison.png)

| Design | Strength | Tradeoff | Full pages |
| --- | --- | --- | --- |
| A · Journal | The maroon masthead and Ellis Island engraving give the publication a recognizable identity. On desktop the reader can see the form and cutoffs together. | The illustration pushes part of the form down on a phone. | [Desktop](images/journal-desktop.png) · [Phone](images/journal-phone.png) |
| B · Index | A compact lookup leaves room to compare the two months and show exactly what moved. | It has less visual character and more numbers to scan. | [Desktop](images/index-desktop.png) · [Phone](images/index-phone.png) |
| C · Harbor | A monochrome photograph, charcoal page and warm dates make a strong dark edition. | The results sit farther down the page. | [Desktop](images/harbor-desktop.png) · [Phone](images/harbor-phone.png) |

## Design research

- [ProPublica’s Nonprofit Explorer](https://projects.propublica.org/nonprofits/) makes its search a central part of the page. Here, the first task is to select a bulletin and a row.
- [Our World in Data](https://ourworldindata.org/redesigning-our-interactive-data-visualizations) gives the source a visible place beside the data. Each concept pairs the month with the verification time and official bulletin. [Stanford’s web credibility guidelines](https://credibility.stanford.edu/guidelines/index.html) also emphasize making facts easy to verify.
- [The U.S. Web Design System](https://designsystem.digital.gov/components/table/) shows responsive treatments for data tables. Index preserves both month labels beside each pair of dates on small screens.
- [HumanSignal’s study of 100 generated websites](https://humansignal.com/blog/ai-has-a-house-style-we-measured-it-across-10-labs/) found gradients on 91 and shadowed cards on 88. [The New Yorker](https://www.newyorker.com/culture/infinite-scroll/the-ai-design-aesthetic-thats-taking-over-the-internet) discusses how repeated styling choices can become recognizable. These patterns alone cannot establish authorship. In these studies, rules separate rows, the selected month sets the hierarchy, and color points to dates and actions.

## Scope and assets

These local studies use saved November and December 2026 data. The check time belongs to the saved edition. No live data is fetched, consent recorded, email sent, or subscription changed. Official links open separately if selected. The gallery is outside the production build.

Journal reuses the project's Ellis Island illustration. Harbor uses [Carol M. Highsmith’s photograph from the Library of Congress](https://www.loc.gov/resource/highsm.13921/) from its [Free to Use and Reuse collection](https://www.loc.gov/free-to-use/statue-of-liberty/). The local [Newsreader](https://fontsource.org/fonts/newsreader/about), [Public Sans](https://fontsource.org/fonts/public-sans/about) and [IBM Plex Sans](https://fontsource.org/fonts/ibm-plex-sans/about) font files include their Open Font Licenses in the assets folder and in the gallery.

To rebuild the HTML after editing the studies, run `node previews/directions/build.mjs` from the project root with the project dependencies installed. The gallery can be opened without a server.
