# syntax=docker/dockerfile:1.7
# NEXOS website image (CL2, PM 9 Dec 2026, D3): static files only on nginx, running as a non-root user. No Node.
# Build context = this folder:  docker build -t nexos-website:cl2 nexos-website
FROM nginxinc/nginx-unprivileged:1.28.2-alpine@sha256:7377697a821c131a924a7105fafbe7414db4e9fcc77a6f08f776f33f141ec3f8
# Our own small server block (replaces the image's default): port 8080, no version in replies, pages only.
# T1-FIX (B106): the access log is the image's own line, but without everything after "?" (invite code, joining code),
# also in the address of the page before. Test: _tools/website-log.test.cjs
COPY <<'EOF' /etc/nginx/conf.d/default.conf
map $request_uri $log_page {
    default "";
    "~^(?<asked_page>[^?]*)" $asked_page;
}
map $http_referer $log_page_before {
    default "";
    "~^(?<page_before>[^?]*)" $page_before;
}
log_format without_query '$remote_addr - $remote_user [$time_local] "$request_method $log_page $server_protocol" '
                         '$status $body_bytes_sent "$log_page_before" '
                         '"$http_user_agent" "$http_x_forwarded_for"';
server {
    listen 8080;
    server_name _;
    server_tokens off;
    access_log /var/log/nginx/access.log without_query;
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
