FROM node:22.13

RUN apt-get update && apt-get install -y ffmpeg

WORKDIR /app

COPY . .

EXPOSE 3000

RUN npm i

CMD ["npm", "run", "start"]