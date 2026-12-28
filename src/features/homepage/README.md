# The homepage

Admins change the homepage, by talking to its agent there. Everyone gets the change at once, and Undo takes it back. Each change is a commit to `templates/home/` in the site's own repository. A deploy keeps those changes and adds its own. When both changed the same lines, or lines next to each other, the admins' homepage stays as it is, and the homepage changes in that deploy aren't shown. GitHub takes them in within about 15 minutes. To bring them into your clone at once:

    git pull https://fabric.codes/_fabric/git main
