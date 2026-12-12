# JavaScript + TypeScript runner (TypeScript runs through Node's built-in type stripping).
FROM node:24-alpine
ENV NODE_ENV=production NODE_OPTIONS="" HOME=/tmp
COPY run.sh init.sh harden.sh /opt/openpad/
RUN sh /opt/openpad/harden.sh
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["/opt/openpad/run.sh"]
