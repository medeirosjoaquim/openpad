FROM python:3.13-alpine
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp
COPY run.sh init.sh harden.sh /opt/openpad/
RUN sh /opt/openpad/harden.sh
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["/opt/openpad/run.sh"]
