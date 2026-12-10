FROM node:24-alpine
WORKDIR /app
COPY package.json server.cjs products.json *.html script.js i18n.js style.css *.jpg *.svg ./
COPY img ./img
COPY vendor ./vendor
ENV HOST=0.0.0.0
EXPOSE 5000
CMD ["node", "server.cjs"]
