# Inference rules

What the wizard decides by itself from a customer file, and where it stops and asks. Scope: users, sites, groups and roles only. Source: the account-configuration review guide (2026-12-03) and three real customer files (a template filled in by the customer, an export from a Mitti account being remapped, a French staff register with five sheets). Real data is never kept in this repository: tests use fictional Acme values.

## Six rules

1. **Site or group.** A place whose records roll up is a site. A set of people who share a function, team or access is a group. A department is a group unless the customer says it is a place. A site can also be a team or a project, and a group may follow a place naming convention (for example "Leeds - Cooks"), so a group that looks like a place is flagged, never refused: the user keeps it or makes it a site, group by group. Words found in a quarter or more of the site names (the company, a brand) never count as a place.
2. **A job title is not a permission.** No admin role from seniority. Roles come from what each audience must do and see.
3. **A mailbox shared by two or more people is not a person.** Nobody uses it as a login. Each person uses the employee ID, and the mailbox is kept in the user field "Shared mailbox". A person with no employee ID cannot be given a login, so they are left out and named in the file check.
4. **Never turn a department or a title into a site without asking.** Offered as a choice, never the default.
5. **Update before creating.** A rename or a membership change on an existing object comes before a new object. Removal always needs the customer's approval.
6. **Say where each inferred item came from.** Source column, the rule used, and how sure the wizard is.

## What the code infers (and the test that proves it)

| Signal in the file | Decision | Test |
|---|---|---|
| A cell value such as `ALL`, `TOUS`, `TOUS SITES`, `Tous les sites` | All-sites person, never a site | `page-inference` 1, `page-scan` |
| A column whose only value is `ALL` (header can be `ALL Acme`) | All-sites column | `page-inference` 2 |
| A column with no value at all | Ignored | `page-inference` 2 |
| `user_<hex>` in an ID column | A Mitti user ID from an export, ignored (not an employee ID) | `page-inference` 2 |
| Group cell `Name\|\|role_<hex>` | Real group of an account export: the id is removed and it is never capped | `page-inference` 2 |
| A team column with more than 30 distinct values | Not turned into groups (per column, not summed over columns) | `page-inference` 2, `page-scan` |
| Two site columns where every value of one sits under one value of the other (8 rows or more, parent has fewer values) | The parent column goes first, whatever the header words say. The page says so | `page-inference` 3 |
| A site name used at two different levels in different rows | Warning with an example. Nothing is changed | `page-inference` 4 |
| The same site name under two parents at the same level | Fine (two cities can each have a "Depot") | `page-inference` 4 |
| One email on rows of different people | Team mailbox: rule 3 | `page-inference` 5, `page-clean` |
| A new top-level site, and one existing top site holds 80% or more of the account's sites | The new site goes under that parent (if the 5 levels allow it). A toggle in the file check turns it off | `page-wave3` 1-3 |
| A new site whose name resembles an existing site that has sites below it | One file-check line: if it is the same place, use the existing site, its people may need the parent too. Nothing changed | `page-wave3` 4 |
| A Status column with values such as left, inactive, suspended, terminated | Those people are left out. A toggle includes them. A column of only "active" stays ignored | `page-wave3` 5 |
| A column named like date of birth, national ID, salary, passport, health, background check | User field hidden on the profile; the COM can show it | `page-wave3` 6, `runner` |
| A group named like a place, a country, a continent, or a site plus other words | Flagged as a choice (keep as group or make a site). Never a blocker | `page-wave3` 7, 9, `page-fixes` |
| 80% or more of at least 3 departments sit under one site only (over at least 2 sites) | One file-check line offers each department as a sub-site under its site. Off by default, the group is kept | `page-batch4` |
| 25% or more of the emails (at least 2) are on a personal mail service (gmail, hotmail...) | One file-check line with the count. Nothing changes | `page-batch4` |

## Known limits

- **Level order needs rows where both columns are filled.** In the remapping export, Region and Country are never filled on the same row, so the data cannot order them. The wizard cannot tell whether such columns are two alternative levels or stacked levels, and the same site written twice in two columns (old name, new name) looks like two levels. Today it only warns when a name is used at two levels.
- **Only the first 8 site columns** of a sheet are reordered from the data.
- **Seat names in an export** (`lite`, `full`, `guest`) are read as before. What `guest` should map to is not verified.
- Out of scope for the wizard: credentials, SSO, seat billing, language codes, handover tracking.
