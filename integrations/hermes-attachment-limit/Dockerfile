# Attachment limit patch baseline: official Hermes v0.23.6.
ARG HERMES_GATEWAY_IMAGE=nousresearch/hermes-agent@sha256:a573bcc2879965f535d2f4be4dae7165df041f162872afde5ad5d87064682761
FROM ${HERMES_GATEWAY_IMAGE}
WORKDIR /opt/hermes
COPY attachment-limit.patch /tmp/athena-attachment-limit.patch
RUN git apply --check /tmp/athena-attachment-limit.patch \
 && git apply /tmp/athena-attachment-limit.patch \
 && rm /tmp/athena-attachment-limit.patch
