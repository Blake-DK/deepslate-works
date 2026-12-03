# deepslate-backups: the nightly dump (deploy/backup-loop.sh) and the dump before a redeploy's migrations
# (pre-deploy.sh) in the postgres image of the database's own major. Built by CI from the repo root.
#
# pg_dump must be at least as new as the server, and a dump is only sure to load into the major that wrote it. So this
# is pinned to the major deploy/images/db is pinned to, and the two move together.
FROM postgres:18-alpine

COPY deploy/backup-loop.sh /backup-loop.sh
# the `db-prep` service: the dump before the migrations, and the test database when it is missing
COPY deploy/images/backups/pre-deploy.sh /usr/local/bin/pre-deploy.sh

CMD ["sh", "/backup-loop.sh"]
