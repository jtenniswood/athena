# Attachment limit patch baseline: official Hermes v0.23.6.
ARG HERMES_GATEWAY_IMAGE=nousresearch/hermes-agent@sha256:0e964bd756f03328d591d12e5457259fdc494f014defc800dfe36798f9d392a8
FROM ${HERMES_GATEWAY_IMAGE}
WORKDIR /opt/hermes
COPY attachment-limit.patch /tmp/athena-attachment-limit.patch
RUN git apply --check /tmp/athena-attachment-limit.patch \
 && git apply /tmp/athena-attachment-limit.patch \
 && rm /tmp/athena-attachment-limit.patch
