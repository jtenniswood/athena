# Attachment limit patch baseline: official Hermes v0.23.6.
ARG HERMES_GATEWAY_IMAGE=nousresearch/hermes-agent@sha256:9e2becbb852d515be0261ae813bffbfc5bd0389446e90e7518f93b4d58be90a0
FROM ${HERMES_GATEWAY_IMAGE}
WORKDIR /opt/hermes
COPY attachment-limit.patch /tmp/athena-attachment-limit.patch
RUN git apply --check /tmp/athena-attachment-limit.patch \
 && git apply /tmp/athena-attachment-limit.patch \
 && rm /tmp/athena-attachment-limit.patch
