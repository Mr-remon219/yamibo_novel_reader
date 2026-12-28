import React, {useEffect, useState} from 'react';
import {getThreadsImageListByWebView} from "../utils";
import ImageLoader from "./ImageLoader";

const MangaCoverImage: React.FC<{ id: string, author: string, width: number, height: number, visible: boolean }> =
  ({
     id,
     author,
     width,
     height,
     visible
   }) => {
    const [loaded, setLoaded] = useState(false);
    const [url, setUrl] = useState('')
    useEffect(() => {
      let cancelled = false;
      getThreadsImageListByWebView(id, author)
        .then((imgList) => {
          if (cancelled || !Array.isArray(imgList) || imgList.length === 0) {
            return;
          }
          const picked =
            imgList.length > 1 && String(imgList[0]).endsWith('gif')
              ? imgList[1]
              : imgList[0];
          setUrl(String(picked));
          setLoaded(true);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [id, author]);
    if (!loaded) {
      return <></>;
    }
    return <ImageLoader visible={visible} resizeMode={'contain'} uri={url} width={width} height={height} fade={true}/>
  };
export default MangaCoverImage;
