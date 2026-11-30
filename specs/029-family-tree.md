# 029 Family tree

Status: Draft: built, awaiting review · PR: [#44](https://github.com/mlapaglia/Yapalytics/pull/44)

## Problem

A long chat with family is full of people: parents, grandparents, partners, kids,
friends, the neighbor everyone talks about. Yapalytics counts who sends messages, but
not who the messages are about. There's no way to see who comes up, how often and
when, what was said about them over the years, or how they're related to each other.

Asking a model about the whole chat doesn't work. A long history is far bigger than a
local model's context, and names alone are unreliable: people write "mom", "Mom",
"MOM's", "mommy" and "jennfier", and many names are also words ("will", "hope").

## Goals and non-goals

- Find the people one conversation names, in code, on this device: every word looked
  up against a list of given names, whatever its capitals, with typos and family words.
- Let the user curate that list: confirm names, set aside words, group the ways one
  person is called.
- Summarize a person with a local model (LM Studio), from only the messages around
  their mentions, read in parts that fit its context.
- Show the dated facts on a timeline, and a debug log of every request and reply.
- Draw a family tree per conversation that the user edits by hand, with relationships
  the summaries and family words suggest for the user to approve or deny.
- Not in scope: any other model backend for summaries (Ollama, Claude), finding people
  across conversations, last names, or telling two people with the same name apart.

## Requirements

### Finding names

- **R1** The search runs over the picked conversation's messages in the selected
  range, in slices (`Background`, spec 028), and reports its progress.
- **R2** Every word is looked up in lowercase, without "'s" and with runs of a letter
  squeezed ("sarahhh"), in: family words (`KIN_TERMS`), the name list
  (`js/data/names.js`), and the first names of the loaded conversations' contacts.
- **R3** The name list is the SSA baby names data: names given at least 50 times since
  1880, most common first. Names that are also everyday words are flagged as everyday
  words; rare names that are words are left out. Built by `tools/build-names.mjs`,
  loaded when the dialog first opens.
- **R4** A word one edit from a name (a letter added, dropped, changed or two swapped,
  same first letter) is counted with that name when the conversation also uses the
  name, unless it's a word, it's used more than the name, or both are common names.
- **R5** A contact's name the list lacks is found as a name. A contact named like a
  word one typo from a name ("Ocean") is found as an everyday word.
- **R6** Each entry has its mentions, first and last dates, the ways it was written,
  and example messages.

### Curating

- **R7** The user confirms entries as names, marks them as not names (and back), groups
  entries as one person, renames a person, takes an entry out of a group, lists a
  spelling counted with a name as someone else, and adds a nickname the list missed.
- **R8** The dialog suggests entries that may be one person: nicknames
  (carltonnorthern/nicknames), short forms ("jen" for "jennifer"), spellings one letter
  apart (one of them rare), and family words that mean the same ("mom", "mama"). An
  everyday word is only suggested once confirmed. A suggestion turned down stays turned
  down for those two people however they're grouped later.
- **R9** The curation is saved per conversation in this browser (`yapa-family`), as
  entry keys: never message text.

### Summaries

- **R10** The Family tab lists the confirmed people, each with Summarize. Summaries
  run one at a time in the order asked, and can be stopped or cancelled.
- **R11** A summary reads the 15 messages before and after each message that mentions
  the person, within that conversation (cut at a silence longer than the conversation
  gap), with overlapping windows merged.
- **R12** The excerpts are packed into parts of at most 20,000 tokens, less when the
  loaded context is smaller. A message too long for a part is split into pieces, each
  after its time and speaker; no text is cut.
- **R13** Each part gets notes (`FAMILY_NOTES_SCHEMA`); notes are combined in rounds
  until they fit one request, then into the profile (`FAMILY_PROFILE_SCHEMA`): summary,
  relationship, dated details, relations and anything unsure.
- **R14** Replies are checked: JSON in the requested form, a summary present, dates
  real days within what was read (others dropped), relations using the tree's words.
- **R15** The summary and its timeline (every checked fact, from the notes and the
  profile) are saved per person in this browser (`yapa-family-summaries`), until the
  user forgets them. Forgetting also stops that conversation's summaries in progress.
- **R16** Debug shows the last run's setup and every request and reply in full.

### Family tree

- **R17** One tree per conversation, saved in this browser (`yapa-family-tree`): people
  added by hand, relationships ("a is the <word> of b") and where people were placed.
- **R18** The tree's people are You, the others in the chat, the confirmed people, and
  people added by hand or named by a relationship. A confirmed person named like a chat
  member is that member, and keeps what the tree said about the member. A person keeps
  what the tree said about them when their names are regrouped (a person's id is their
  most mentioned name, so grouping Sarah under Sally moves Sarah's links to Sally).
- **R19** Relationships come from the user, from summaries (suggestions about the
  people as the curation has them when the summary ends) and from family words (a suggestion to
  You for a person with no relationship yet). Suggestions are approved (or approved
  about the other person instead) or denied; denied ones aren't suggested again. When
  two links come to say the same thing, the decision is kept over a suggestion, and
  denying the suggestion leaves the decision.
- **R20** The Family view draws family relationships and pets as a layered tree;
  Everyone also draws friends, coworkers, roommates, neighbors and others, beside it.
  Adding one of those in Family switches to Everyone and says why.
- **R21** Where the user drags people is kept per view; new people are placed by their
  relatives without covering anyone. Tidy up lays it out again. Fit and Save PNG.

## Privacy

- Finding names, curating and the tree run on this device. The name list is a static
  file served with the site.
- Message text leaves the browser only when the user clicks Summarize, and only to the
  LM Studio server set on the AI analysis tab (spec 002), usually on this machine. Only
  the windows around the person's mentions are sent, never the rest of the chat.
- Saved in localStorage until forgotten: the curation (entry keys), summaries (the
  model's summary, details and timeline, which describe the person), and the tree
  (people's names, relationships, short evidence lines and places). No messages.
- Cytoscape and cytoscape-dagre are downloaded from jsDelivr the first time the tree
  opens. Nothing is sent to it.
- The debug log, with the excerpts sent, is kept in memory for this tab only.

## Design

- **Name data:** `js/data/names.js` (`NAME_DATA`: names, everyday, nearWords,
  nicknames), generated by `tools/build-names.mjs` from the SSA data, SCOWL word lists
  (to flag everyday words and words one typo from a name) and the nicknames CSV.
- **Search:** `js/names.js`: `nameLexicon`, `findNamesSteps` (a generator), and the
  curation (`curateNames`, `Curate`). Dialog: `js/ui/family-dialog.js` (`#familyDlg`).
- **Summaries:** `js/family-summary.js` (windows, parts, prompts, schemas, checks,
  timeline) and `js/panels/family.js` (the tab, queue, debug dialog). LM Studio calls go
  through `AiRunners.lmstudio` with `json_schema`, `maxTokens` and a `trace` callback.
- **Tree:** `js/family-tree.js` (pure: relationship words, people, suggestions, edits,
  elements, layout keeping) and `js/panels/family-tree.js` (Cytoscape, the side panel).

## Acceptance criteria

Each one is checked by at least one test that names it.

### Finding names

- **AC1** Given no conversation picked, the Family tab asks for one; given one, its
  Family tree button opens the dialog.
- **AC2** While the search runs the dialog shows how far it is; then it lists the names,
  family words and everyday words found, each with its mentions.
- **AC3** "SARAH's", "sarah" and "sarahhh" are all Sarah.
- **AC4** "mom's", "MOM" and "moms" are the family word "mom", saying Parent; "papa"
  and "gram" say Grandparent.
- **AC5** A name that's also an everyday word ("will") is listed as an everyday word,
  apart from names; rare names that are words aren't in the list.
- **AC6** "jennfier", in a chat that also says "jennifer", counts with Jennifer. Not
  when the rare spelling is used about as often, the word is used more than the name,
  it's a word ("marry"), or both are common names ("Mary", "Mark").
- **AC7** A contact's name the list lacks is found as a name; a contact named "Ocean" is
  found as an everyday word.
- **AC8** Opening an entry shows the messages that mention it, its first and last
  mention and examples; a date shows that day's messages.
- **AC9** The filter narrows the list; opening the dialog again keeps the result.

### Curating

- **AC10** Confirming a name and marking a word as not a name are saved in this
  browser without message text, and read back with anything malformed dropped.
- **AC11** Ticked entries group as one person, their mentions counted together, or go
  to Not names together.
- **AC12** Nicknames, short forms, spellings one letter apart and family words that
  mean the same are suggested; two common names one letter apart aren't. Same person
  groups them.
- **AC13** An everyday word isn't suggested until confirmed. A pair turned down isn't
  suggested again, through any of their spellings, however they're grouped later.
- **AC14** A person can be renamed, an entry taken out of a group, a spelling listed as
  someone else, and a nickname the list missed added.

### Summaries

- **AC15** Done shows the Family tab with a card per confirmed person: mentions and role.
- **AC16** Summarize sends only the 15 messages before and after each mention, cut at
  the edges of the conversation and merged when they touch.
- **AC17** Excerpts are under day headers with time and speaker, in parts of about
  20,000 tokens (less with a small context). A message longer than a part is split
  into pieces that are all sent.
- **AC18** The prompt names the person, every way they're called, and asks whose
  relative a family word means.
- **AC19** A long history is read in parts with progress, the notes combined, then the
  profile. A second summary waits its turn and can be cancelled.
- **AC20** A fact dated outside what was read, or on a day that doesn't exist
  (February 31), is dropped; a profile in the requested form keeps its details. A
  reply that isn't JSON, or has no summary, shows an error on the card and in the log.
- **AC21** The summary is saved and shown again after reloading, with a timeline of
  every checked fact by day; pointing at a day lists its facts. Forget these summaries
  removes them.
- **AC22** Forget these summaries while one of this conversation's summaries is
  running stops it: no summary is saved afterwards.
- **AC23** Debug shows how the summary was set up and every request and reply in full.
- **AC24** With LM Studio unreachable, the card says what to do.

### Family tree

- **AC25** "Linda is the mother of You" and "You are the son of Linda" are one
  relationship, parent first; so are "Rex is the pet of Linda" and "Linda is the owner
  of Rex". These are the words a summary may answer with.
- **AC26** The tree has You, the chat's others, confirmed people, people added by hand
  and new names. A confirmed Sarah is chat member Sarah Jones, and relationships and
  places saved for Sarah Jones move to her; grouped under Sally later, they move to
  Sally.
- **AC27** A summary's relations become suggestions about people by name or nickname,
  or new people; they replace that person's earlier ones, never repeat what the tree
  says or denied, and never point at someone taken out or regrouped away while the
  summary ran.
- **AC28** A person found as "mom" with no relationship yet gets "is the mother of You"
  suggested, which can be approved about the other person instead.
- **AC29** Approving a suggestion naming someone new adds them, in every link that names
  them; if two links then say the same thing, the decision is kept, and denying the
  other leaves it.
- **AC30** People and relationships can be added and taken out by hand; taken out ones
  are kept as denied.
- **AC31** Family draws parents above children, pets below owners, partners side by
  side, and no friends. Everyone adds friends and others beside the tree. Adding a
  friend in Family switches to Everyone and says so.
- **AC32** Where people were dragged is kept when the tree changes and after loading
  again, until Tidy up. A new person is placed by a relative, never on top of someone.
- **AC33** The tree is saved per conversation, without message text, and read back
  with anything malformed dropped.

## Open questions

- Summaries only use LM Studio. Should Ollama or Claude (spec 002's backends) be
  options, given Claude would send the excerpts off the device?
- Two people with the same first name (two Sarahs) are one entry. Splitting by context
  would need the model.
