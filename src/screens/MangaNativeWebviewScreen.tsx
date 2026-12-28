import React from 'react';
import BrowserWebview from '../components/BrowserWebview';
import {getMobileThreadUrl} from '../constants/urls';

const MangaNativeWebviewScreen: React.FC<any> = ({route, navigation}) => {
  const {id} = route.params;
  return <BrowserWebview url={getMobileThreadUrl(String(id))} navigation={navigation} />;
};

export default MangaNativeWebviewScreen;
