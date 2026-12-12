FROM eclipse-temurin:25-jdk-alpine
ENV HOME=/tmp JAVA_TOOL_OPTIONS=""
COPY run.sh init.sh harden.sh /opt/openpad/
RUN sh /opt/openpad/harden.sh
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["/opt/openpad/run.sh"]
