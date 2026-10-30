# MinIO — rasmiy image registry bloklanganda binary dan yig‘iladi
FROM alpine:3.20
RUN apk add --no-cache curl ca-certificates \
  && curl -fsSL -o /usr/bin/minio https://dl.min.io/server/minio/release/linux-amd64/minio \
  && chmod +x /usr/bin/minio \
  && mkdir -p /data
EXPOSE 9000 9001
ENTRYPOINT ["/usr/bin/minio"]
CMD ["server", "/data", "--console-address", ":9001"]
