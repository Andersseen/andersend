## Why

The guide recommends one project per application, but the dashboard holds one key and a key sees one
project. With two applications, the owner could manage only one.

## What Changes

- `ANDERSEND_API_KEYS` gives the dashboard Worker one operator key per named project.
- The project is part of the address (`/p/<name>/…`) and of the backend path; a selector changes it.
- The skip link no longer leaves the page (it resolved against `<base href="/">`).

`ANDERSEND_API_KEY` keeps working for one project. The API and its permissions do not change.

## Alternatives

One owner key for every project would add new projects by itself, but it needs a cross-project
permission in every API route, and leaking it would open everything. The owner chose separate keys.

## Non-goals

Creating projects or keys from the dashboard, and a combined view of several projects.
