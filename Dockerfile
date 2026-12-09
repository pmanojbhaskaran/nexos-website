# syntax=docker/dockerfile:1.7
# NEXOS website image (CL2, PM 9 Dec 2026, D3): static files only on nginx, running as a non-root user. No Node.
# Build context = this folder:  docker build -t nexos-website:cl2 nexos-website
FROM nginxinc/nginx-unprivileged:1.28.2-alpine@sha256:7377697a821c131a924a7105fafbe7414db4e9fcc77a6f08f776f33f141ec3f8
# Our own small server block (replaces the image's default): port 8080, no version in replies, pages only.
COPY <<'EOF' /etc/nginx/conf.d/default.conf
server {
    listen 8080;
    server_name _;
    server_tokens off;
    root /usr/share/nginx/html;
    index index.html;
    location / {
        try_files $uri $uri.html $uri/ =404;
    }
}
EOF
COPY --chown=root:root *.html /usr/share/nginx/html/
COPY --chown=root:root public /usr/share/nginx/html/public
USER 101
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
