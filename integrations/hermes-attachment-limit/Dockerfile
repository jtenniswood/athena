# Attachment limit patch baseline: official Hermes v0.23.6.
ARG HERMES_GATEWAY_IMAGE=nousresearch/hermes-agent@sha256:33935c28e77a282086c6e976adb9887221b846fa7f8ef775a93b8b5d47f0c84e
FROM ${HERMES_GATEWAY_IMAGE}
WORKDIR /opt/hermes
COPY attachment-limit.patch /tmp/athena-attachment-limit.patch
RUN git apply --check /tmp/athena-attachment-limit.patch \
 && git apply /tmp/athena-attachment-limit.patch \
 && rm /tmp/athena-attachment-limit.patch
