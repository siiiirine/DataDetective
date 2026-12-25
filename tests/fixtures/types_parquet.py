"""Creates types.parquet with Apache Arrow: python types_parquet.py types.parquet"""
import sys, datetime as d, pyarrow as pa, pyarrow.parquet as pq
t=pa.table({"id":pa.array([1,2,3,4],pa.int64()),"name":["a","b",None,"d"],"when":pa.array([d.datetime(2024,1,2,3,4,5),None,d.datetime(2024,1,4),d.datetime(2024,1,5)],pa.timestamp("us")),"x":[1.5,float("nan"),float("inf"),-2.0],"ok":[True,False,None,True]})
pq.write_table(t,sys.argv[1],compression="zstd")
