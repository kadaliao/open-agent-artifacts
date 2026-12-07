# 发版用的镜像：直接装发布页上那份 Linux 二进制（.github/workflows/release.yml 准备好构建目录），
# 和仓库根目录的 Dockerfile（从源码编）得到的镜像一样。
FROM gcr.io/distroless/cc-debian12:nonroot
ARG TARGETARCH
# bin/ 里是 open-agent-artifacts 和指向它的软链接 open-agent-docs（改名前的名字）；整个目录复制，软链接才保留
COPY ${TARGETARCH}/bin/ /usr/local/bin/
COPY --chown=65532:65532 data /data
# 默认值故意写旧名字 OAD_*：旧名字优先级最低，用户 -e 设新名字 OAA_* 或旧名字都能盖过它；
# 写成新名字的话，老用户 -e OAD_DATA_DIR=… 会被镜像的默认值盖掉（新名字优先）
ENV OAD_HOST=0.0.0.0 \
    OAD_PORT=8848 \
    OAD_DATA_DIR=/data
VOLUME /data
EXPOSE 8848
USER nonroot
ENTRYPOINT ["/usr/local/bin/open-agent-artifacts"]
CMD ["serve"]
