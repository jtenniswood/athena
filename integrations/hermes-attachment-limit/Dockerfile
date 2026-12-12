# Attachment limit patch baseline: official Hermes v0.23.6.
ARG HERMES_GATEWAY_IMAGE=nousresearch/hermes-agent@sha256:08cb9e4a747055943ab6e7d9c3940c1a622cd032e7bf2f0c63cf9afcb080158a
FROM ${HERMES_GATEWAY_IMAGE}
WORKDIR /opt/hermes
COPY attachment-limit.patch /tmp/athena-attachment-limit.patch
RUN git apply --check /tmp/athena-attachment-limit.patch \
 && git apply /tmp/athena-attachment-limit.patch \
 && rm /tmp/athena-attachment-limit.patch
