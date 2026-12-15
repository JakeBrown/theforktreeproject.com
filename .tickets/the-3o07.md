---
id: the-3o07
status: closed
deps: []
links: []
created: 2026-12-15T00:48:50Z
type: task
priority: 2
assignee: Jake Brown
---
# Host the education video at an unlisted URL

Serve Maddie’s education MP4 directly, with a hard-to-guess URL, seeking support and no search indexing or public links. No landing page.


## Notes

**2026-12-15T00:50:53Z**

Added direct MP4 streaming from the private forktree-unlisted-videos R2 bucket. Object names use a random 128-bit suffix and are kept out of git, page analytics and the sitemap. Delete the object to revoke a link. Build and 58 tests passed.
